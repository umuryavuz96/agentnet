// A modal is a <dialog v-modal>: the browser's top layer puts it over the app and makes the rest inert. The caller's own
// state (v-if) opens and closes it. Esc stays with the caller: closedby="none" stops the browser's own close.
import { shallowRef, type ObjectDirective } from "vue";
import "./modal.css";

/** The open modals, the top one last. A popover or a toast goes into the top one, else the modal makes it inert. */
export const modals = shallowRef<HTMLDialogElement[]>([]);

export const vModal: ObjectDirective<HTMLDialogElement> = {
  mounted(el) {
    el.setAttribute("data-modal", ""); // an attribute: a bound :class on the element writes over an added class
    el.setAttribute("role", "presentation"); // the panel inside carries role="dialog" and the name
    el.setAttribute("closedby", "none");
    el.setAttribute("autofocus", ""); // focus lands on the dialog, not on its first button; the caller moves it
    el.addEventListener("cancel", (e) => e.preventDefault());
    el.showModal();
    modals.value = [...modals.value, el];
  },
  // close() before the leave animation: it gives focus back and frees the app at once, and the element still fades out
  beforeUnmount(el) {
    modals.value = modals.value.filter((m) => m !== el);
    el.close();
  },
};
