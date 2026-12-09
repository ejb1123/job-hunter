// Settings → Local watchlist: Tier-1 employers within the drive radius that
// the user checks by hand weekly. The Today page shows
// the due ones.
import { listWatchlist } from "../../../lib/db/index.mjs";
import SettingsNav from "../../components/SettingsNav";
import RelDate from "../../components/RelDate";
import DataTable from "../../components/ui/DataTable";
import ActionForm, { Submit } from "../../components/ActionForm";
import { saveWatchlistAction, deleteWatchlistAction } from "../../actions";
import PageHeader from "../../components/ui/PageHeader";
import Field, { FieldRow } from "../../components/ui/Field";
import Card, { Disclosure } from "../../components/ui/Card";
import Section from "../../components/ui/Section";
import StatusBadge from "../../components/ui/StatusBadge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Local watchlist" };

function Fields({ c = {} }) {
  return (
    <>
      <FieldRow>
        <Field grow label="Company">
          <input name="name" defaultValue={c.name ?? ""} required maxLength={120} />
        </Field>
        <Field grow label="Location">
          <input name="location" defaultValue={c.location ?? ""} maxLength={160} />
        </Field>
        <Field label="Drive (minutes)">
          <input name="drive_minutes" type="number" min={0} max={600} defaultValue={c.drive_minutes ?? ""} />
        </Field>
        <Field label="ATS">
          <input name="ats" defaultValue={c.ats ?? ""} maxLength={60} />
        </Field>
      </FieldRow>
      <FieldRow>
        <Field grow label="Careers URL">
          <input name="careers_url" type="url" defaultValue={c.careers_url ?? ""} maxLength={2000} />
        </Field>
        <Field label="Last checked">
          <input name="last_checked" type="date" defaultValue={c.last_checked ?? ""} />
        </Field>
        <Field check label="fetched automatically" title="Covered by the daily fetch (its public board is a watch company): never shows as due."><input type="checkbox" name="auto_scraped" defaultChecked={!!c.auto_scraped} /></Field>
      </FieldRow>
      <Field label="Why watch it">
        <input name="why" defaultValue={c.why ?? ""} maxLength={2000} />
      </Field>
    </>
  );
}

export default async function Watchlist() {
  const list = await listWatchlist();
  return (
    <>
      <PageHeader title="Settings" />
      <SettingsNav />
      <Section title="Local watchlist" count={list.length} note="careers pages you check by hand each week; tick them off on Today. Click a reason to edit the company." show>
      <DataTable
        columns={[
          { key: "name", label: "Company", type: "text" },
          { key: "drive", label: "Drive", type: "num" },
          { key: "checked", label: "Last checked", type: "date" },
          { key: "actions", label: "", sortable: false },
        ]}
        rows={list.map((c) => ({
          key: c.id,
          values: { name: c.name, drive: c.drive_minutes, checked: c.last_checked },
          node: (
            <tr key={c.id}>
              <td>
                {c.careers_url ? (
                  <a href={c.careers_url} target="_blank" rel="noopener noreferrer">
                    {c.name}
                  </a>
                ) : (
                  c.name
                )}{" "}
                {c.auto_scraped && <StatusBadge tone="off" title="Covered by the daily fetch: never shows as due">auto</StatusBadge>}{" "}
                <span className="muted">
                  {c.location}
                  {c.ats ? ` · ${c.ats}` : ""}
                </span>
                <Disclosure label={c.why || "Edit"}>
                  <ActionForm action={saveWatchlistAction} hidden={{ id: c.id }}>
                    <Fields c={c} />
                    <FieldRow>
                      <Submit>Save</Submit>
                    </FieldRow>
                  </ActionForm>
                </Disclosure>
              </td>
              <td className="ui-cell-nowrap">{c.drive_minutes != null ? `~${c.drive_minutes} min` : ""}</td>
              <td className="ui-cell-nowrap muted">
                <RelDate date={c.last_checked} dash="never" />
              </td>
              <td className="ui-cell-actions">
                <ActionForm action={deleteWatchlistAction} hidden={{ id: c.id }} inline confirm={`Remove ${c.name} from the local watchlist?`}>
                  <Submit danger>Remove</Submit>
                </ActionForm>
              </td>
            </tr>
          ),
        }))}
      />
      <Card collapsible title="Add a company">
        <ActionForm action={saveWatchlistAction} resetOnOk>
          <Fields />
          <FieldRow>
            <Submit>Add</Submit>
          </FieldRow>
        </ActionForm>
      </Card>
      </Section>
    </>
  );
}
