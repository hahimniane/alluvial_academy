/**
 * Opens the browser's own calendar or clock for an input.
 *
 * Chrome and Edge open it only from the small icon at the end of the field.
 * A field drawn as one clickable box (the input laid invisibly over its
 * label) hides that icon, so a click anywhere else on the box does nothing
 * the user can see. Calling this from the input's onClick opens the picker
 * wherever the box is clicked. Safari and Firefox open it on the click
 * themselves; asking again there changes nothing.
 */
export function openNativePicker(input: Pick<HTMLInputElement, "showPicker">): void {
  try {
    input.showPicker();
  } catch {
    // A browser without showPicker, or one that refuses it here, keeps its
    // own click behaviour.
  }
}
