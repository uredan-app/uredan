export function restoreFocusAfterPendingAction(element: Element | null) {
  if (!(element instanceof HTMLElement)) return;
  const trigger = element;
  let remainingFrames = 60;
  function restore() {
    if (!trigger.isConnected) return;
    // A pending-state update can commit after the first animation frame.
    // Focusing a still-disabled button is a no-op, so await its enabled state.
    if (trigger.matches(":disabled")) {
      remainingFrames -= 1;
      if (remainingFrames > 0) window.requestAnimationFrame(restore);
      return;
    }
    trigger.focus();
  }
  window.requestAnimationFrame(restore);
}
