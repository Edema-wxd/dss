"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type NumberRules, caretAfter, cleanNumber, countKept, groupNumber, rawNumber, sameNumber } from "@/lib/number-text";

// A number field that shows thousands commas as you type (450,100, not 450100). It stands in for
// <input type="number">: handlers still get the plain number text in e.target.value, a form still
// posts the plain number under the field's name, and min and max still stop a form being sent.
// A minus is allowed when min allows it. As with type="number", a decimal can be typed anywhere but a
// form won't send one unless step allows it.

type Props = Omit<React.ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "onBlur"> & {
  value?: string | number | null;
  defaultValue?: string | number | null;
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
};

/** The event with e.target.value (and currentTarget's) reading the plain number, not the commas text. */
function plain<E extends React.SyntheticEvent<HTMLInputElement>>(e: E, raw: string): E {
  const el = new Proxy(e.target as HTMLInputElement, {
    get(t, p) {
      if (p === "value") return raw;
      const v = Reflect.get(t, p, t);
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  // the event underneath keeps its methods (preventDefault and the rest)
  return Object.assign(Object.create(e) as E, { target: el, currentTarget: el });
}

export function NumberInput({ value, defaultValue, onChange, onBlur, name, step, min, max, inputMode, ref, ...rest }: Props) {
  const rules: NumberRules = { decimals: true, negative: min === undefined || Number(min) < 0 };
  const wholeOnly = !(step === "any" || (step !== undefined && !Number.isInteger(Number(step))));
  const outside = value === undefined ? undefined : rawNumber(value, rules);
  const [text, setText] = useState(() => groupNumber(outside ?? rawNumber(defaultValue, rules)));
  const [seen, setSeen] = useState(outside);
  // the parent changed the value itself (a reset, a copied month): show it, unless it's what's typed
  if (outside !== seen) {
    setSeen(outside);
    if (outside !== undefined && !sameNumber(outside, cleanNumber(text, rules))) setText(groupNumber(outside));
  }
  const raw = cleanNumber(text, rules);

  const box = useRef<HTMLInputElement | null>(null);
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current !== null && box.current && document.activeElement === box.current) box.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text]);

  // text fields don't check min and max, so say what's wrong the way a number field would
  useEffect(() => {
    const n = Number(raw);
    let msg = "";
    if (raw === "-" || raw === ".") msg = "Enter a number.";
    else if (raw !== "" && min !== undefined && n < Number(min)) msg = `Enter ${groupNumber(String(min))} or more.`;
    else if (raw !== "" && max !== undefined && n > Number(max)) msg = `Enter ${groupNumber(String(max))} or less.`;
    else if (wholeOnly && !Number.isInteger(n)) msg = "Enter a whole number.";
    box.current?.setCustomValidity(msg);
  }, [raw, min, max, wholeOnly]);

  return (
    <>
      <input
        {...rest}
        ref={(el) => {
          box.current = el;
          if (typeof ref === "function") ref(el);
          else if (ref) ref.current = el;
        }}
        type="text"
        inputMode={inputMode ?? (rules.negative ? "text" : "decimal")}
        autoComplete="off"
        value={text}
        onChange={(e) => {
          const typed = e.target.value;
          const next = cleanNumber(typed, rules);
          const shown = groupNumber(next);
          caret.current = caretAfter(shown, countKept(typed.slice(0, e.target.selectionStart ?? typed.length)));
          setText(shown);
          onChange?.(plain(e, next));
        }}
        onBlur={onBlur && ((e) => onBlur(plain(e, raw)))}
      />
      {name && <input type="hidden" name={name} value={raw} />}
    </>
  );
}
