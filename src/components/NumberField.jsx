import { useUi } from "../ui.js";
import { cleanInput, parseNumber } from "../utils.js";

export default function NumberField({ label, value, onChange, limit, example, integer = false, tip, warnAbove, warnText }) {
  const { t, fmt, describe } = useUi();
  const n = parseNumber(value);
  const tooBig = n > limit.max;
  const tooSmall = n > 0 && n < limit.min;
  const warn = warnAbove && n > warnAbove && !tooBig;

  return (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode={integer ? "numeric" : "decimal"}
        value={value}
        placeholder={example}
        maxLength={integer ? 2 : 6}
        aria-invalid={tooBig || tooSmall}
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(cleanInput(e.target.value, integer))}
      />
      {n > 0 && !integer && !tooBig && !tooSmall && !warn && <small className="words">{t.thatIs} {describe(n)}</small>}
      {tooBig && <small className="err">{integer ? t.maxCount(fmt(limit.max)) : `${t.maxMeters(fmt(limit.max))} ${tip || ""}`}</small>}
      {tooSmall && <small className="err">{integer ? t.minText(fmt(limit.min)) : t.minText(describe(limit.min))}</small>}
      {warn && <small className="err">{warnText}</small>}
    </label>
  );
}
