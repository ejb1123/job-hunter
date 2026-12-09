// Settings → Tracks & filters: the vocabulary scripts/scrape matches postings
// against. Every
// term is matched as a word-bounded phrase.
import { listTracks, listFilterTerms } from "../../../lib/db/index.mjs";
import SettingsNav from "../../components/SettingsNav";
import ActionForm, { Submit } from "../../components/ActionForm";
import { saveTrackAction, addFilterTermAction, updateFilterTermAction, deleteFilterTermAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Field from "../../components/ui/Field";
import Section from "../../components/ui/Section";
import { Disclosure } from "../../components/ui/Card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tracks & filters" };

function TermList({ terms, kind, track, placeholder, children }) {
  return (
    <>
      <ul className="ui-chips">
        {terms.map((t) => (
          <li key={t.id} className="ui-chip" data-off={t.enabled ? undefined : ""} title={t.note ?? undefined}>
            {t.term}
            {t.note ? <span className="muted">*</span> : null}
            <ActionForm action={deleteFilterTermAction} hidden={{ id: t.id }} inline confirm={`Remove “${t.term}”?`}>
              <Submit quiet title="Remove this term">×</Submit>
            </ActionForm>
          </li>
        ))}
      </ul>
      <ActionForm action={addFilterTermAction} hidden={{ kind, track_id: track ?? "" }} inline resetOnOk>
        <input name="term" required maxLength={120} size={22} placeholder={placeholder} aria-label="New term" />
        <input name="note" maxLength={2000} size={28} placeholder="why (optional)" aria-label="Note" />
        <Submit>Add</Submit>
      </ActionForm>
      <Disclosure label={children ? "Rename, notes, on/off" : "Notes, on/off"}>
        <div className="ui-stack">
          {children}
          {terms.map((t) => (
            <ActionForm key={t.id} action={updateFilterTermAction} hidden={{ id: t.id }} inline>
              <input name="term" defaultValue={t.term} maxLength={120} size={22} aria-label="Term" />
              <input name="note" defaultValue={t.note ?? ""} maxLength={2000} size={48} placeholder="why it exists" aria-label="Note" />
              <Field check label="on"><input type="checkbox" name="enabled" defaultChecked={t.enabled} /></Field>
              <Submit>Save</Submit>
            </ActionForm>
          ))}
        </div>
      </Disclosure>
    </>
  );
}

export default async function Filters() {
  const [tracks, terms] = await Promise.all([listTracks(), listFilterTerms()]);
  const of = (kind, track = null) => terms.filter((t) => t.kind === kind && (track == null || t.track_id === track));
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />
      <Disclosure label="How matching works">
        <ul className="ui-list muted">
          <li>A posting is kept when its title matches a track keyword, matches no exclude, and its location is in the metro list or reads as remote-US.</li>
          <li>Terms are word-bounded phrases: “it manager” never matches “audit manager”.</li>
          <li>A metro token ending in a state code (“, il”, “, ny”) also matches the spelled-out state. Qualify any town name that exists elsewhere.</li>
          <li>After changing a filter, read the rows the next fetch admits: the rows, not the counts.</li>
          <li>An asterisk marks a term with a note. Hover to read it.</li>
        </ul>
      </Disclosure>

      {tracks.map((t) => (
        <Section key={t.id} title={`Track ${t.id.toUpperCase()}`} count={of("track_title", t.id).length} note={t.label} show>
          <TermList terms={of("track_title", t.id)} kind="track_title" track={t.id} placeholder="e.g. network engineer">
            <ActionForm action={saveTrackAction} hidden={{ id: t.id }} inline>
              <input name="label" defaultValue={t.label} required maxLength={200} size={60} aria-label="Track label" />
              <Submit>Rename track</Submit>
            </ActionForm>
          </TermList>
        </Section>
      ))}

      <Section title="Title excludes" count={of("title_exclude").length} note="a title containing one is rejected, even when a track keyword hits" show>
        <TermList terms={of("title_exclude")} kind="title_exclude" placeholder="e.g. software engineer" />
      </Section>

      <Section title="Metro locations" count={of("metro").length} note="places you would commute to; on-site and hybrid roles must match one" show>
        <TermList terms={of("metro")} kind="metro" placeholder="e.g. springfield, il" />
      </Section>

      <Section title="Remote keywords" count={of("remote").length} show>
        <TermList terms={of("remote")} kind="remote" placeholder="e.g. remote" />
      </Section>

      <Section title="Foreign markers" count={of("foreign").length} note="a remote location naming only these regions is not remote-US; add markers as leaks surface" show>
        <TermList terms={of("foreign")} kind="foreign" placeholder="e.g. portugal" />
      </Section>
    </>
  );
}
