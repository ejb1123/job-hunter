// Settings: automation and profile.
import { getSettings, getProfile, listTracks, usageToday, assistantUsageToday, LLM_BACKENDS, WORK_AUTH, WORK_AUTH_LABEL, CLEARANCE, CLEARANCE_LABEL } from "../../lib/db/index.mjs";
import SettingsNav from "../components/SettingsNav";
import RelDate from "../components/RelDate";
import ActionForm, { Submit } from "../components/ActionForm";
import { updateSettingsAction, updateProfileAction, updateAssistantSettingsAction } from "../actions";
import PageHeader from "../components/ui/PageHeader";
import Field, { FieldRow } from "../components/ui/Field";
import Section from "../components/ui/Section";
import { Disclosure } from "../components/ui/Card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Settings" };

export default async function Settings() {
  const [s, profile, tracks, used, asst] = await Promise.all([getSettings(), getProfile(), listTracks(), usageToday(), assistantUsageToday()]);
  const p = profile ?? {};
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />

      <Section
        title="Automation"
        note={
          <>
            {used} of {s.llm.max_claude_runs_per_day} AI runs used today · changed <RelDate date={s.updated_at} />
          </>
        }
      >
        <ActionForm action={updateSettingsAction}>
          <FieldRow grid>
            <Field label="AI backend">
              <select name="llm_backend" defaultValue={s.llm.backend}>
                {LLM_BACKENDS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                    {b === "ollama" ? " (not built yet — refuses to run)" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="AI runs per day" hint="Hard cap. A full auto-tailor costs 4." title="Hard cap on headless claude runs per local day, enforced in code. A full auto-tailor costs 4 (review, resume, letter, audit).">
              <input name="max_claude_runs_per_day" type="number" min={0} max={200} defaultValue={s.llm.max_claude_runs_per_day} required />
            </Field>
            <Field label="Run timeout (minutes)" hint="A run is killed after this." title="A single headless run is killed after this many minutes.">
              <input name="run_timeout_minutes" type="number" min={1} max={120} defaultValue={s.llm.run_timeout_minutes} required />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field label="Auto-tailor at fit score" hint="0–10. Also the “high” tier in lists." title="Postings scoring at or above this (after honest adjudication) are auto-tailored into review-pending drafts, and shown as fresh high scorers on Today.">
              <input name="score_threshold" type="number" min={0} max={10} step="0.1" defaultValue={s.autopilot.score_threshold} required />
            </Field>
            <Field label="Auto-tailors per day" hint="Bounds quota burn." title="Bounds quota burn: at most this many postings auto-tailored per day.">
              <input name="max_auto_tailors_per_day" type="number" min={0} max={50} defaultValue={s.autopilot.max_auto_tailors_per_day} required />
            </Field>
            <Field label="Pay floor (USD a year)" hint="Skips listed bands that top out below it." title="Auto-tailoring skips a posting whose LISTED pay band tops out below this. Postings with no listed band are unaffected.">
              <input name="comp_floor" type="number" min={0} step={1000} defaultValue={s.autopilot.comp_floor} required />
            </Field>
            <Field label="Minimum requirement rows" hint="Thinner scores are left to you." title="A score resting on fewer requirement rows than this is too thin to trust; those postings are left for you to judge.">
              <input name="min_requirements" type="number" min={0} max={100} defaultValue={s.autopilot.min_requirements} required />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field label="Daily sweep hour (0–23)" hint="Local time. Applies after scripts/install-autopilot." title="Local time of the daily sweep. Takes effect when you re-run scripts/install-autopilot.">
              <input name="schedule_hour" type="number" min={0} max={23} defaultValue={s.schedule.hour} required />
            </Field>
            <Field label="Minute">
              <input name="schedule_minute" type="number" min={0} max={59} defaultValue={s.schedule.minute} required />
            </Field>
          </FieldRow>
          <FieldRow>
            <Submit primary>Save automation</Submit>
          </FieldRow>
        </ActionForm>
        <Disclosure label="What reads these">
          <p className="ui-xrow-facts">
            The autopilot sweep, the AI buttons and the Today page. Nothing is ever submitted to an employer automatically, whatever
            these say. Hover a field for the full rule.
          </p>
        </Disclosure>
      </Section>

      <Section
        id="assistant"
        title="Assistant"
        note={`${asst.used} of ${asst.cap} turns used today · est. $${asst.cost.toFixed(2)}`}
      >
        <ActionForm action={updateAssistantSettingsAction}>
          <FieldRow grid>
            <Field label="Model" hint="A Claude model id. Runs on your Claude Code login." title="The model the in-app assistant and the Today briefing run on, through your own Claude Code login on this Mac. No API key is used.">
              <input name="assistant_model" defaultValue={asst.model} required maxLength={80} pattern="[a-z0-9][a-z0-9._\[\]\-]*" list="assistant-models" />
            </Field>
            <Field label="Assistant turns per day" hint="Each message you send, and each Brief me, is one." title="Hard cap on assistant turns per local day, enforced in code. Separate from the AI runs cap above, which the autopilot and the AI buttons spend.">
              <input name="max_assistant_turns_per_day" type="number" min={0} max={1000} defaultValue={asst.cap} required />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field label="Cost cap per reply (USD)" hint="A reply stops when its estimated cost passes this." title="Enforced by the Agent SDK (maxBudgetUsd) for each reply. An estimate, not a bill.">
              <input name="assistant_turn_budget_usd" type="number" min={0.05} max={50} step={0.05} defaultValue={asst.turnBudgetUsd} required />
            </Field>
            <Field label="Cost cap per day (USD)" hint="0 turns it off. Resets at midnight." title="No new assistant turn starts once today's estimated spend reaches this.">
              <input name="assistant_day_budget_usd" type="number" min={0} max={500} step={0.5} defaultValue={asst.dayBudgetUsd} required />
            </Field>
            <Field label="Steps per reply" hint="Tool calls plus model calls in one reply." title="The most model round trips one reply may take (Agent SDK maxTurns).">
              <input name="assistant_max_steps" type="number" min={1} max={60} defaultValue={asst.maxSteps} required />
            </Field>
          </FieldRow>
          <datalist id="assistant-models">
            <option value="claude-opus-5-5" />
            <option value="claude-sonnet-5-5" />
            <option value="claude-haiku-5-5" />
            <option value="claude-fable-5-2" />
          </datalist>
          <FieldRow>
            <Submit primary>Save assistant</Submit>
          </FieldRow>
        </ActionForm>
      </Section>

      <Section title="Profile" note="used on cover-letter letterheads; resume variants carry their own contact line">
        <ActionForm action={updateProfileAction}>
          <FieldRow grid>
            <Field label="Name">
              <input name="name" defaultValue={p.name ?? ""} required maxLength={120} />
            </Field>
            <Field label="Email">
              <input name="email" type="email" defaultValue={p.email ?? ""} maxLength={254} />
            </Field>
            <Field label="Phone">
              <input name="phone" defaultValue={p.phone ?? ""} maxLength={40} />
            </Field>
            <Field label="Location">
              <input name="location" defaultValue={p.location ?? ""} maxLength={120} />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field grow label="Acceptable locations" hint="Comma-separated.">
              <input name="locations_ok" defaultValue={(p.locations_ok ?? []).join(", ")} />
            </Field>
            <Field label="Pay floor (USD a year)" hint="Optional.">
              <input name="comp_floor" type="number" min={0} step={1000} defaultValue={p.comp_floor ?? ""} />
            </Field>
            <Field label="Tracks in play" hint={`Of ${tracks.map((t) => t.id).join(", ")}.`}>
              <input name="tracks" defaultValue={(p.tracks ?? []).join(", ")} />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field label="Work authorization" hint="Answers knockout questions in ATS prep.">
              <select name="work_authorization" defaultValue={p.work_authorization ?? ""}>
                <option value="">Not recorded</option>
                {WORK_AUTH.map((k) => <option key={k} value={k}>{WORK_AUTH_LABEL[k]}</option>)}
              </select>
            </Field>
            <Field label="Security clearance">
              <select name="clearance" defaultValue={p.clearance ?? ""}>
                <option value="">Not recorded</option>
                {CLEARANCE.map((k) => <option key={k} value={k}>{CLEARANCE_LABEL[k]}</option>)}
              </select>
            </Field>
            <Field grow label="Clearance note" hint="Optional.">
              <input name="clearance_note" defaultValue={p.clearance_note ?? ""} />
            </Field>
          </FieldRow>
          <FieldRow grid>
            <Field label="On-call rotation" hint="Answers shift and on-call questions in ATS prep.">
              <select name="accepts_on_call" defaultValue={p.accepts_on_call == null ? "" : p.accepts_on_call ? "true" : "false"}>
                <option value="">Not recorded</option>
                <option value="true">Accepts on-call</option>
                <option value="false">Does not accept on-call</option>
              </select>
            </Field>
            <Field grow label="On-call note" hint="Optional.">
              <input name="on_call_note" defaultValue={p.on_call_note ?? ""} />
            </Field>
          </FieldRow>
          <Field label="Links" hint="One per line: Label | https://…">
            <textarea name="links" className="prose" rows={3} defaultValue={(p.links ?? []).map((l) => `${l.label} | ${l.url}`).join("\n")} />
          </Field>
          <FieldRow>
            <Submit primary>Save profile</Submit>
          </FieldRow>
        </ActionForm>
      </Section>
    </>
  );
}
