import { Subject } from "@microsoft/msfs-sdk";

/** Keeps the text of a TextBox model in upper case (datalink text is upper case; secrets must not use this) */
export function upperCase(model: Subject<string>): void {
  model.sub((value) => {
    const upper = value.toUpperCase();
    if (upper !== value) model.set(upper);
  }, true);
}
