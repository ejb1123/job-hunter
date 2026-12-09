// Button primitive. variant: "default" | "primary" | "danger" | "quiet".
// `busy` shows the spinner and disables the button. `hotkey` names the key
// that presses this button when its row is keyboard-selected (see
// components/Keyboard.js). Plain presentational component — usable from
// server and client components; ActionForm's <Submit> and RunButton render it.
export default function Button({ variant = "default", busy = false, type = "button", disabled, hotkey, children, ...rest }) {
  return (
    <button
      className="ui-btn"
      data-variant={variant}
      data-hotkey={hotkey}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && <span className="ui-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}
