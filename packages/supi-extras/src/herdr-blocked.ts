/** Payload of the `herdr:blocked` event that Herdr's Pi integration counts. */
export type HerdrBlockedEvent = { active: true; label: string | undefined } | { active: false };

/**
 * Tracks whether the session waits for the user and reports each change once.
 *
 * Two sources open a wait: a Pi dialog other than a custom screen (`ui_prompt_start`), and
 * custom screens that announce a wait (`WAITING_UI_START_EVENT`). The label prefers the
 * newest waiting screen, then the dialog title.
 */
export class HerdrBlockedState {
  readonly #emit: (event: HerdrBlockedEvent) => void;
  /** Title of the open dialog; `null` while none is open. */
  #dialogTitle: string | undefined | null = null;
  /** Labels of the open waiting screens, oldest first. */
  #waitingUis: Array<string | undefined> = [];
  #blocked = false;

  constructor(emit: (event: HerdrBlockedEvent) => void) {
    this.#emit = emit;
  }

  openDialog(title: string | undefined): void {
    this.#dialogTitle = title;
    this.#update();
  }

  closeDialog(): void {
    this.#dialogTitle = null;
    this.#update();
  }

  openWaitingUi(label: string | undefined): void {
    this.#waitingUis.push(label);
    this.#update();
  }

  closeWaitingUi(): void {
    this.#waitingUis.pop();
    this.#update();
  }

  /** Forget open waits; a reported wait ends. */
  reset(): void {
    this.#dialogTitle = null;
    this.#waitingUis = [];
    this.#update();
  }

  /** Emit only on changes: Herdr counts each activation and expects one end for it. */
  #update(): void {
    const next = this.#dialogTitle !== null || this.#waitingUis.length > 0;
    if (this.#blocked === next) return;
    this.#blocked = next;
    const label = this.#waitingUis.at(-1) ?? this.#dialogTitle ?? undefined;
    this.#emit(next ? { active: true, label } : { active: false });
  }
}
