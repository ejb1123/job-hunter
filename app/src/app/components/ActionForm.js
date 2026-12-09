"use client";
// Form shell for every write in the app: calls a server action with the
// form's data, shows the action's verdict inline (✓ message / ✗ why not), and
// refreshes the server-rendered page on success. The action is invoked by
// hand rather than through <form action> so a validation error never wipes
// what was typed (React resets uncontrolled fields after a form action).
//
//   <ActionForm action={saveContactAction} hidden={{ id }}>
//     <label>Name <input name="name" defaultValue=… /></label>
//     <Submit>Save</Submit>
//   </ActionForm>
//
// Props: hidden (extra name/value pairs), confirm (ask first), resetOnOk
// (clear the fields after a successful add), layout ("stack" default |
// "inline" one line | "fill" full width). Styled as .ui-form in ui/ui.css;
// fields inside are ui/Field, the button is ui/Button via <Submit>.
import { createContext, useContext, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "./ui/Button";

const Pending = createContext(false);

export default function ActionForm({ action, hidden, confirm, resetOnOk, inline, layout, children }) {
  const [state, setState] = useState(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const ref = useRef(null);

  function onSubmit(e) {
    e.preventDefault();
    if (confirm && !window.confirm(confirm)) return;
    // The clicked button's name/value (e.g. two buttons, one form) rides along.
    const fd = new FormData(e.currentTarget, e.nativeEvent.submitter ?? undefined);
    setState(null);
    startTransition(async () => {
      let res;
      try {
        res = await action(fd);
      } catch (err) {
        res = { error: `Could not reach the app: ${err?.message ?? err}` };
      }
      setState(res ?? { error: "No response" });
      if (res?.ok) {
        if (resetOnOk) ref.current?.reset();
        router.refresh();
        window.dispatchEvent(new Event("jh:changed")); // sidebar counts
      }
    });
  }

  return (
    <form ref={ref} onSubmit={onSubmit} className="ui-form" data-layout={layout ?? (inline ? "inline" : "stack")}>
      {Object.entries(hidden ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v ?? ""} />
      ))}
      <Pending.Provider value={pending}>{children}</Pending.Provider>
      {state?.error && (
        <span className="ui-form-error" role="alert">
          {" "}✗ {state.error}
        </span>
      )}
      {state?.ok && <span className="ui-form-ok" role="status"> ✓ {state.message}</span>}
    </form>
  );
}

export function Submit({ children = "Save", name, value, title, danger, quiet, primary, hotkey }) {
  const pending = useContext(Pending);
  return (
    <Button type="submit" variant={danger ? "danger" : quiet ? "quiet" : primary ? "primary" : "default"} busy={pending} hotkey={hotkey} name={name} value={value} title={title}>
      {children}
    </Button>
  );
}
