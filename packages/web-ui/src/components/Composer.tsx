// cloud-pi-web-ui: adapted copy of deepseek-harness packages/client/ui-conversation/src/client/input/machine.ts facade
// (commit da0d9842537f; dsh-v0.2.3-alpha.4). Replaces the DSH submit machine with a protocol submit boundary.
// See PATCHES.md.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useI18n } from "../adapter/i18n.tsx";
import css from "./app.module.css";

export function Composer({
  disabled,
  pending,
  onSubmit,
  onStop,
}: {
  readonly disabled: boolean;
  readonly pending: boolean;
  onSubmit: (text: string) => Promise<boolean>;
  onStop: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "24px";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [text]);
  const send = async (): Promise<void> => {
    const value = text.trim();
    if (!value || disabled) return;
    if (await onSubmit(value)) setText("");
  };
  const keydown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };
  return (
    <div className={css.composerWrap}>
      <div className={css.composer}>
        <textarea
          ref={area}
          value={text}
          placeholder={t("conversation.placeholder")}
          onChange={event => setText(event.target.value)}
          onKeyDown={keydown}
          rows={1}
          disabled={disabled}
        />
        <div className={css.composerActions}>
          {pending ? (
            <button className={css.dangerButton} type="button" onClick={onStop}>
              {t("conversation.stop")}
            </button>
          ) : (
            <button
              className={css.primaryButton}
              type="button"
              disabled={disabled || !text.trim()}
              onClick={() => void send()}
            >
              {t("conversation.send")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
