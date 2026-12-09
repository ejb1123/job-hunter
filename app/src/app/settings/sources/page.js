// Settings → Sources: what scripts/scrape fetches. An enabled source here is
// live on the next fetch — there is no separate "deploy" step.
import { listWatchCompanies, listScrapeSources, ATS_TYPES } from "../../../lib/db/index.mjs";
import SettingsNav from "../../components/SettingsNav";
import DataTable from "../../components/ui/DataTable";
import ActionForm, { Submit } from "../../components/ActionForm";
import { saveWatchCompanyAction, deleteWatchCompanyAction, saveScrapeSourceAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Callout from "../../components/ui/Callout";
import Field, { FieldRow } from "../../components/ui/Field";
import Section from "../../components/ui/Section";
import StatusBadge from "../../components/ui/StatusBadge";
import Card, { Disclosure } from "../../components/ui/Card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sources" };

const SOURCE_TITLE = {
  hn_who_is_hiring: "Hacker News “Who is hiring?”",
  remotive: "Remotive",
  themuse: "The Muse",
  usajobs: "USAJOBS (needs USAJOBS_API_KEY in .env)",
  jobspy: "LinkedIn + Indeed (JobSpy sidecar)",
};

function CompanyFields({ c = {} }) {
  return (
    <>
      <FieldRow>
        <Field grow label="Company">
          <input name="name" defaultValue={c.name ?? ""} required maxLength={120} />
        </Field>
        <Field label="ATS">
          <select name="ats" defaultValue={c.ats ?? "greenhouse"}>
            {ATS_TYPES.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Board slug" title="Greenhouse / Lever / Ashby board token, or SmartRecruiters company id">
          <input name="slug" defaultValue={c.slug ?? ""} maxLength={120} />
        </Field>
        <Field check label="enabled"><input type="checkbox" name="enabled" defaultChecked={c.enabled ?? true} /></Field>
      </FieldRow>
      <FieldRow>
        <Field label="Workday tenant" title="Workday only: <tenant>.<host>.myworkdayjobs.com/<site>">
          <input name="tenant" defaultValue={c.tenant ?? ""} maxLength={120} />
        </Field>
        <Field label="Workday host">
          <input name="host" defaultValue={c.host ?? ""} maxLength={12} placeholder="wd5" size={6} />
        </Field>
        <Field label="Workday site">
          <input name="site" defaultValue={c.site ?? ""} maxLength={120} />
        </Field>
        <Field label="Group">
          <input name="section" defaultValue={c.section ?? ""} maxLength={120} list="wc-sections" />
        </Field>
      </FieldRow>
      <Field label="Why it is watched">
        <input name="note" defaultValue={c.note ?? ""} maxLength={2000} />
      </Field>
    </>
  );
}

function SourceFields({ s }) {
  const c = s.config ?? {};
  const lines = (a) => (a ?? []).join("\n");
  switch (s.key) {
    case "hn_who_is_hiring":
      return null;
    case "remotive":
      return (
        <Field label="Searches" hint="One per line.">
          <textarea name="searches" className="prose" rows={4} defaultValue={lines(c.searches)} />
        </Field>
      );
    case "themuse":
      return (
        <FieldRow>
          <Field grow label="Categories" hint="One per line.">
            <textarea name="categories" className="prose" rows={2} defaultValue={lines(c.categories)} />
          </Field>
          <Field label="Pages per category">
            <input name="pages" type="number" min={1} max={20} defaultValue={c.pages ?? 5} required />
          </Field>
        </FieldRow>
      );
    case "usajobs":
      return (
        <FieldRow>
          <Field grow label="Keywords" hint="One per line.">
            <textarea name="keywords" className="prose" rows={3} defaultValue={lines(c.keywords)} />
          </Field>
          <Field label="Location name">
            <input name="location_name" defaultValue={c.location_name ?? ""} required maxLength={120} />
          </Field>
          <Field label="Radius (miles)">
            <input name="radius_miles" type="number" min={1} max={500} defaultValue={c.radius_miles ?? 50} required />
          </Field>
          <Field check label="also search remote"><input type="checkbox" name="include_remote" defaultChecked={!!c.include_remote} /></Field>
        </FieldRow>
      );
    case "jobspy":
      return (
        <>
          <FieldRow>
            <Field check label="LinkedIn"><input type="checkbox" name="site_linkedin" defaultChecked={!!c.sites?.linkedin} /></Field>
            <Field check label="Indeed"><input type="checkbox" name="site_indeed" defaultChecked={!!c.sites?.indeed} /></Field>
            <Field label="Results per search" hint="Per site. Max 25." title="Per search, per site. Hard-capped at 25.">
              <input name="results_wanted" type="number" min={1} max={25} defaultValue={c.results_wanted ?? 20} required />
            </Field>
            <Field label="Max age (hours)">
              <input name="hours_old" type="number" min={1} max={720} defaultValue={c.hours_old ?? 72} required />
            </Field>
            <Field label="Sleep (seconds)" hint="Between requests. Min 4." title="Pause between requests. Minimum 4.">
              <input name="sleep_seconds" type="number" min={4} max={120} defaultValue={c.sleep_seconds ?? 8} required />
            </Field>
            <Field check label="fetch LinkedIn descriptions"><input type="checkbox" name="linkedin_fetch_description" defaultChecked={c.linkedin_fetch_description !== false} /></Field>
          </FieldRow>
          <FieldRow>
            <Field grow label="Search terms" hint="One per line. Terms × scopes is capped at 12 searches a run.">
              <textarea name="search_terms" className="prose" rows={6} defaultValue={lines(c.search_terms)} />
            </Field>
            <Field grow label="Scopes" hint="One per line: Location | remote, or Location | miles.">
              <textarea
                name="scopes"
                className="prose"
                rows={6}
                defaultValue={(c.scopes ?? []).map((x) => `${x.location} | ${x.is_remote ? "remote" : (x.distance ?? 50)}`).join("\n")}
              />
            </Field>
            <Field grow label="Company excludes" hint="One per line. Staffing-agency noise.">
              <textarea name="company_exclude" className="prose" rows={6} defaultValue={lines(c.company_exclude)} />
            </Field>
          </FieldRow>
        </>
      );
    default:
      return null;
  }
}

export default async function Sources() {
  const [companies, sources] = await Promise.all([listWatchCompanies(), listScrapeSources()]);
  const sections = [...new Set(companies.map((c) => c.section).filter(Boolean))];
  const enabled = companies.filter((c) => c.enabled).length;
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />
      <Callout>
        An enabled source or company is live on the next fetch or scheduled sweep. Add new ones switched off and turn
        them on right before the run you intend.
      </Callout>

      <Section title="Query sources" count={sources.length} note={`${sources.filter((s) => s.enabled).length} enabled`} show>
      {sources.map((s) => (
        <Card collapsible key={s.key} title={<>
            {SOURCE_TITLE[s.key] ?? s.key}{" "}
            <StatusBadge tone={s.enabled ? "ok" : "off"}>{s.enabled ? "enabled" : "off"}</StatusBadge></>}>
          <ActionForm action={saveScrapeSourceAction} hidden={{ key: s.key }}>
            {s.key !== "jobspy" && (
              <Field check label="enabled"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /></Field>
            )}
            <SourceFields s={s} />
            <Field label="Notes">
              <textarea name="note" className="prose" rows={2} defaultValue={s.note ?? ""} />
            </Field>
            <FieldRow>
              <Submit>Save</Submit>
            </FieldRow>
          </ActionForm>
        </Card>
      ))}
      </Section>

      <Section title="Watch companies" count={companies.length} note={`company job boards polled directly; ${enabled} enabled`} show>
      <datalist id="wc-sections">
        {sections.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <Card collapsible title="Add a company board">
        <ActionForm action={saveWatchCompanyAction} resetOnOk>
          <CompanyFields c={{ enabled: false }} />
          <FieldRow>
            <Submit>Add company</Submit>
            <span className="muted">Starts switched off. A slug that answers is not proof of identity: check real payload rows first.</span>
          </FieldRow>
        </ActionForm>
      </Card>
      <DataTable
        columns={[
          { key: "name", label: "Company", type: "text", width: "42%" },
          { key: "ats", label: "ATS", type: "text" },
          { key: "board", label: "Board", type: "text" },
          { key: "section", label: "Group", type: "text" },
          { key: "enabled", label: "On", type: "text" },
          { key: "actions", label: "", sortable: false },
        ]}
        rows={companies.map((c) => {
          const board = c.ats === "workday" ? `${c.tenant}.${c.host}/${c.site}` : c.slug;
          return {
            key: c.id,
            values: { name: c.name, ats: c.ats, board, section: c.section, enabled: c.enabled ? "yes" : "no" },
            node: (
              <tr key={c.id}>
                <td>
                  {c.name}
                  <Disclosure label={c.note || "Edit"}>
                    <ActionForm action={saveWatchCompanyAction} hidden={{ id: c.id }}>
                      <CompanyFields c={c} />
                      <FieldRow>
                        <Submit>Save</Submit>
                      </FieldRow>
                    </ActionForm>
                  </Disclosure>
                </td>
                <td className="muted">{c.ats}</td>
                <td>
                  <code>{board}</code>
                </td>
                <td className="muted">{c.section ?? ""}</td>
                <td>{c.enabled ? "yes" : <span className="muted">off</span>}</td>
                <td className="ui-cell-actions">
                  <ActionForm action={deleteWatchCompanyAction} hidden={{ id: c.id }} inline confirm={`Remove ${c.name} from the watch list? Its already-fetched postings stay.`}>
                    <Submit danger>Remove</Submit>
                  </ActionForm>
                </td>
              </tr>
            ),
          };
        })}
      />
      </Section>
    </>
  );
}
