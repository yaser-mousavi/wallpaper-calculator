import { useUi } from "../ui.js";
import { LIMITS } from "../utils.js";
import NumberField from "./NumberField.jsx";

export default function Result({ result, issues, partTitle, wallTitle, spare, spareCount, setSpare, children }) {
  const { t, fmt, paperLabel, lang } = useUi();
  const sep = lang === "fa" ? "؛ " : "; ";

  if (!result) return <p className="muted">{t.resultEmpty}</p>;

  if (result.tooHigh) {
    const where = result.index !== undefined ? `${partTitle(result.index)} · ${wallTitle(result.index, result.wallIndex)}` : "";
    return <p className="error">{t.tooHigh(where)}</p>;
  }

  const totals = result.groupResults.map((g) => ({ ...g, totalRolls: g.totalRolls + spareCount }));
  const grand = totals.reduce((sum, g) => sum + g.totalRolls, 0);
  const multi = totals.length > 1;

  return (
    <>
      {issues.length > 0 && (
        <ul className="warn">
          {issues.map((i) => (
            <li key={i}>⚠️ {i}</li>
          ))}
        </ul>
      )}

      {!multi && (
        <div className="big">
          {fmt(grand)} <span>{t.rollWord}</span>
        </div>
      )}

      {result.partResults.map((pr) => (
        <div className="res-part" key={pr.index}>
          <h3>{partTitle(pr.index)}</h3>
          <ul className="res-walls">
            {pr.walls.map((w) => {
              const pieces = result.pieceInfo.filter((x) => x.wallId === w.id);
              return (
                <li key={w.id}>
                  <div className="line">
                    <span>
                      {wallTitle(pr.index, w.wallIndex)} <small>({paperLabel(w.roll, w.type)})</small>
                    </span>
                    <b>
                      {fmt(w.totalRolls)} {t.rollWord}
                    </b>
                  </div>
                  <small className="block">{t.stripsInfo(fmt(w.strips), fmt(w.perRoll), fmt(w.allowance))}</small>
                  {w.pieceStrips > 0 && (
                    <small className="block">
                      <b>{t.trimLabel}:</b> {w.extraRolls > 0 ? t.incl(fmt(w.extraRolls)) : t.noExtra}
                      {pieces.length > 0 && ` — ${pieces.map((x) => `${x.title} ${x.dims}`).join(sep)}`}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {multi && (
        <div className="res-part">
          <h3>{t.totalByPaper}</h3>
          <ul className="res-walls">
            {totals.map((g) => (
              <li key={g.key}>
                <div className="line">
                  <span>{paperLabel(g.roll, g.type)}</span>
                  <b>
                    {fmt(g.totalRolls)} {t.rollWord}
                  </b>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="spare">
        <NumberField label={t.spareLabel} value={spare} onChange={setSpare} limit={LIMITS.spare} example={t.exSpare} integer />
      </div>
      {spareCount > 0 && <small className="muted">{t.spareNote(fmt(spareCount))}</small>}
      {children}
    </>
  );
}
