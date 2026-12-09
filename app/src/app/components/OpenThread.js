"use client";
// A link-styled button that opens a stored assistant thread in the drawer
// (the Feedback page's evidence points at the thread an item came from).
export default function OpenThread({ id, children }) {
  return (
    <button
      type="button"
      className="ui-linklike"
      onClick={() => window.dispatchEvent(new CustomEvent("jh:assistant-thread", { detail: { id } }))}
    >
      {children}
    </button>
  );
}
