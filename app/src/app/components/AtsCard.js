// The ATS report for one resume against one posting (scripts/lib/ats.mjs):
// rubric match, parse check, knockout prep, missing terms split into what the
// bank backs and what it does not, typos, and the Workday skills list.
// Server component; everything it shows is in the stored report row.
//
//   row     an ats_reports row (with `stale` and `history` when it is an
//           application's — lib/db getApplicationAts)
//   arg     what "Check again" runs scripts/ats on (slug or posting uid)
//   compact the per-variant view on a posting page: no parse or typo detail
//           (those belong to the resume, not the posting)
import Link from "next/link";
import RunButton from "./RunButton";
import RelDate from "./RelDate";
import CopyText from "./CopyText";
import Card, { Disclosure } from "./ui/Card";
import StatusBadge from "./ui/StatusBadge";
import Callout from "./ui/Callout";
import Match from "./ui/Match";

const CLASS_LABEL = { must: "must-have", duty: "core duty", nice: "nice-to-have" };
const PARSE_TONE = { pass: "ok", warn: "warn", fail: "danger" };
const KO_TONE = { ok: "ok", flag: "danger", ask: "warn" };
const KO_LABEL = { ok: "ok", flag: "risk", ask: "you answer" };

const BankIds = ({ ids }) =>
  ids.map((id, i) => (
    <span key={id}>
      {i > 0 && ", "}
      <Link href={`/bank#${id}`} className="ui-ats-id">
        {id}
      </Link>
    </span>
  ));

function Placement({ c }) {
  if (c.type === "years") return c.points ? "met" : "not met";
  if (c.placement === "absent") return "absent";
  return `${c.placement === "bullet" ? "in a bullet" : "Skills or summary only"}${c.form === "synonym" ? ", other wording" : ""}`;
}

export default function AtsCard({ row, arg, title = "ATS check", compact = false, open = true, id = "ats" }) {
  const rep = row.report;
  const ru = rep.rubric;
  const m = rep.missing;
  const scored = row.rubric_state === "scored";
  const flags = rep.knockouts.filter((k) => k.level !== "ok");
  const typoCount = rep.typos.words.length + rep.typos.doubled.length;
  const failing = rep.parse.items.filter((i) => i.status !== "pass");

  return (
    <Card id={id} collapsible={compact} open={open} title={title}>
      <div className="ui-ats-head">
        <span className="ui-ats-stat" data-lead="">
          <span className="ui-ats-label">Rubric match</span>
          <Match value={row.rubric_match} state={row.rubric_state} ai={row.ai_domain} />
          {scored && <span className="muted">of 100</span>}
        </span>
        {!compact && (
          <>
            <span className="ui-ats-stat">
              <span className="ui-ats-label">Parse</span>
              <StatusBadge tone={PARSE_TONE[row.parse_status]}>{row.parse_status}</StatusBadge>
            </span>
            <span className="ui-ats-stat">
              <span className="ui-ats-label">Typos</span>
              {rep.typos.checked ? (
                <StatusBadge tone={typoCount ? "danger" : "ok"}>{typoCount || "none"}</StatusBadge>
              ) : (
                <StatusBadge tone="warn">not checked</StatusBadge>
              )}
            </span>
          </>
        )}
        <span className="ui-ats-stat">
          <span className="ui-ats-label">Knockouts</span>
          <StatusBadge tone={flags.some((k) => k.level === "flag") ? "danger" : flags.length ? "warn" : "ok"}>
            {flags.length ? `${flags.length} to prepare` : rep.knockouts.length ? "clear" : "none found"}
          </StatusBadge>
        </span>
        <span className="ui-ats-stat">
          <span className="ui-ats-label">Missing, bank backs</span>
          <StatusBadge tone={m.supported.length ? "warn" : "ok"}>{m.supported.length}</StatusBadge>
        </span>
        <span className="ui-ats-stat">
          <span className="ui-ats-label">Gaps</span>
          <StatusBadge tone="neutral">{m.gaps.length}</StatusBadge>
        </span>
        <span className="ui-ats-end">
          <span className="muted">
            checked <RelDate date={row.computed_at} />
          </span>
          <RunButton
            compact
            variant="quiet"
            action="ats"
            arg={arg}
            label="Check again"
            title="scripts/ats: re-reads the resume PDF the way an ATS does and rebuilds this report. No AI, nothing leaves this machine."
          />
        </span>
      </div>

      {row.stale && (
        <Callout>
          This report is out of date: {row.stale}. Press “Check again”.
        </Callout>
      )}
      {rep.ai_domain.flag && (
        <Callout>
          <StatusBadge tone="warn">judge by hand — AI domain</StatusBadge> This posting is dense with AI/ML terms (
          {rep.ai_domain.terms.join(", ")}). The same words name a different discipline there, so the rubric match
          is not trusted without a read.
        </Callout>
      )}
      {!scored && <p className="ui-note">Too thin to score: {ru.thin_reason}.</p>}

      <p className="ui-ats-formula">
        {ru.formula}{" "}
        {scored && (
          <>
            Here: {ru.points} of {ru.weight_total} weighted points over {ru.criteria.length} terms (
            {["must", "duty", "nice"]
              .filter((k) => ru.by_class?.[k]?.terms)
              .map((k) => `${ru.by_class[k].matched}/${ru.by_class[k].terms} ${CLASS_LABEL[k]}`)
              .join(", ")}
            ), taken from {ru.source === "worksheet" ? "the fit worksheet's" : "the posting's"} {ru.rows} requirement rows.{" "}
          </>
        )}
        It orders the recruiter's queue; nothing in an ATS rejects on it. Degree and certificate requirements are
        under Knockouts, not in this number.
        {row.history?.length > 0 && scored && (
          <>
            {" "}
            Earlier resume versions:{" "}
            {row.history.map((h) => (h.rubric_match == null ? "thin" : h.rubric_match)).join(" ← ")}.
          </>
        )}
      </p>

      <div className="ui-ats-grid">
        <section>
          <h4>
            Missing, supported by the bank <span className="ui-section-count">{m.supported.length}</span>
          </h4>
          {m.supported.length === 0 ? (
            <p className="muted">Nothing: every posting term the bank backs is on the page.</p>
          ) : (
            <>
              <p className="muted">
                True to add. Open the cited entry first and word it the way the entry does.
              </p>
              <ul className="ui-ats-list">
                {m.supported.map((x) => (
                  <li key={x.label}>
                    <span className="ui-ats-term">{x.label}</span>{" "}
                    <span className="ui-tag" data-class={x.class}>{CLASS_LABEL[x.class]}</span>
                    <BankIds ids={x.entries.map((e) => e.id)} />
                    {x.caution?.length > 0 && (
                      <span className="ui-warn">
                        {" "}
                        · read first: <BankIds ids={x.caution} />
                      </span>
                    )}
                    <div className="ui-ats-quote">
                      {x.entries[0].snippet} <span className="muted">({x.entries[0].strength}, {x.entries[0].where})</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {m.listed_only.length > 0 && (
            <>
              <h4>
                In Skills only <span className="ui-section-count">{m.listed_only.length}</span>
              </h4>
              <p className="muted">On the page, but only as a list item. A bullet that shows it counts for more; these entries could carry one.</p>
              <ul className="ui-ats-list">
                {m.listed_only.map((x) => (
                  <li key={x.label}>
                    <span className="ui-ats-term">{x.label}</span>{" "}
                    <span className="ui-tag" data-class={x.class}>{CLASS_LABEL[x.class]}</span>
                    <BankIds ids={x.entries.map((e) => e.id)} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {m.their_wording.length > 0 && (
            <>
              <h4>
                Their wording <span className="ui-section-count">{m.their_wording.length}</span>
              </h4>
              <ul className="ui-ats-list">
                {m.their_wording.map((x) => (
                  <li key={x.label}>
                    <span className="ui-ats-term">{x.label}</span>: posting says “{x.posting_says.join("”, “")}”, the resume says “
                    {x.resume_says.join("”, “")}”
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section>
          <h4>
            Missing, not supported <span className="ui-section-count">{m.gaps.length}</span>
          </h4>
          {m.gaps.length === 0 ? (
            <p className="muted">No gaps among the terms this posting names.</p>
          ) : (
            <>
              <p className="muted">Real gaps. Never add these; prepare an honest answer, or skip the role.</p>
              <ul className="ui-ats-list">
                {m.gaps.map((x) => (
                  <li key={x.label}>
                    <span className="ui-ats-term">{x.label}</span>{" "}
                    <span className="ui-tag" data-class={x.class}>{CLASS_LABEL[x.class]}</span>
                    {x.contested && (
                      <span className="muted">
                        the bank says no in <BankIds ids={x.contested.denies} />
                      </span>
                    )}
                    {x.nearest?.length > 0 && (
                      <div className="ui-ats-quote">
                        nearest evidence:{" "}
                        {x.nearest.map((n, i) => (
                          <span key={n.label}>
                            {i > 0 && "; "}
                            {n.label} (<BankIds ids={n.entries} />)
                          </span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section>
          <h4>
            Knockout prep <span className="ui-section-count">{rep.knockouts.length}</span>
          </h4>
          <p className="muted">Questions on the application form are the only thing that rejects automatically.</p>
          {rep.knockouts.length === 0 ? (
            <p className="muted">No knockout criteria found in the posting text.</p>
          ) : (
            <ul className="ui-ats-list">
              {rep.knockouts.map((k) => (
                <li key={k.key}>
                  <StatusBadge tone={KO_TONE[k.level]}>{KO_LABEL[k.level]}</StatusBadge>{" "}
                  <span className="ui-ats-term">{k.label}</span>
                  <div>
                    {k.standing}
                    {k.bank.length > 0 && (
                      <>
                        {" "}
                        (<BankIds ids={k.bank} />)
                      </>
                    )}
                  </div>
                  {k.quote && <div className="ui-ats-quote">“{k.quote}”</div>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {!compact && (
          <section>
            <h4>
              Parse check <StatusBadge tone={PARSE_TONE[rep.parse.status]}>{rep.parse.status}</StatusBadge>
            </h4>
            <p className="muted">
              Read from <code>{rep.resume.pdf}</code>
              {rep.resume.pdf_source === "cache-render"
                ? " — rendered just for this check, because no current PDF is registered for this resume text"
                : ", the registered PDF"}
              .
            </p>
            <ul className="ui-ats-list">
              {rep.parse.items.map((i) => (
                <li key={i.key}>
                  <StatusBadge tone={PARSE_TONE[i.status]}>{i.status}</StatusBadge> <span className="ui-ats-term">{i.label}</span>
                  <div className={i.status === "pass" ? "muted" : undefined}>{i.detail}</div>
                </li>
              ))}
            </ul>
            <h4>
              Typos{" "}
              {rep.typos.checked ? (
                <StatusBadge tone={typoCount ? "danger" : "ok"}>{typoCount || "none"}</StatusBadge>
              ) : (
                <StatusBadge tone="warn">not checked</StatusBadge>
              )}
            </h4>
            {!rep.typos.checked ? (
              <p className="ui-note">{rep.typos.note}</p>
            ) : typoCount === 0 ? (
              <p className="muted">
                None found ({rep.typos.tool}; product names from the bank and the term list are allowed).
              </p>
            ) : (
              <ul className="ui-ats-list">
                {rep.typos.words.map((w) => (
                  <li key={w.word}>
                    <span className="ui-ats-term">{w.word}</span>
                    {w.suggest.length > 0 && <span className="muted"> — did you mean {w.suggest.join(", ")}?</span>}
                    <div className="ui-ats-quote">…{w.context}…</div>
                  </li>
                ))}
                {rep.typos.doubled.map((w, i) => (
                  <li key={`d${i}`}>
                    doubled word “<span className="ui-ats-term">{w.word}</span>”
                    <div className="ui-ats-quote">…{w.context}…</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {rep.workday.applies && (
        <div className="ui-ats-workday">
          <h4>Workday Skills field</h4>
          <p className="muted">
            Workday never fills Skills from the resume. Type these in on the form; each one is on this resume.
          </p>
          {rep.workday.skills.length ? (
            <CopyText text={rep.workday.skills.join(", ")} />
          ) : (
            <p className="muted">No posting terms matched this resume yet.</p>
          )}
        </div>
      )}

      {ru.criteria.length > 0 && (
        <Disclosure label={`All ${ru.criteria.length} rubric terms, line by line`}>
          <table className="ui-table ui-ats-terms">
            <thead>
              <tr>
                <th>Term</th>
                <th>Kind</th>
                <th>Weight</th>
                <th>Points</th>
                <th>On the resume</th>
                <th>From the posting</th>
              </tr>
            </thead>
            <tbody>
              {ru.criteria.map((c) => (
                <tr key={c.label}>
                  <td>{c.label}</td>
                  <td className="muted">{CLASS_LABEL[c.class]}</td>
                  <td className="ui-cell-mono">{c.weight}</td>
                  <td className="ui-cell-mono">{c.points}</td>
                  <td className={c.points ? undefined : "muted"}>
                    <Placement c={c} />
                    {c.resume_forms?.length > 0 && <span className="muted"> · {c.resume_forms.join(", ")}</span>}
                  </td>
                  <td className="muted">{c.from}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure>
      )}
      {compact && failing.length > 0 && (
        <p className="ui-note">This base variant has parse warnings: {failing.map((i) => i.label).join(", ")}.</p>
      )}
    </Card>
  );
}
