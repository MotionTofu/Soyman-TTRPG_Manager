import { useState } from "react";
import { choices, readStyle, saveStyle, type WorkStyle } from "./workStyle";

const labels = { text: "Текст", density: "Плотность", target: "Кнопки", decor: "Оформление", motion: "Движение", guise: "Образ при запуске" };

export function WorkStyleSettings() {
  const [style, update] = useState(readStyle);
  const [failed, setFailed] = useState(false);
  return <section className="card stack">
    <h3>Рабочее пространство</h3>
    <p>Настройки этого профиля в текущем браузере. Масштаб страницы меняется в браузере, масштаб карты и графа — в самом инструменте.</p>
    <div className="work-options">{(Object.keys(choices) as (keyof WorkStyle)[]).map(field =>
      <label key={field}>{labels[field]}
        <select value={style[field]} onChange={event => {
          const next = { ...style, [field]: Number(event.target.value) };
          update(next);
          setFailed(!saveStyle(next));
        }}>{choices[field].map((label, index) => <option key={label} value={index}>{label}</option>)}</select>
      </label>)}</div>
    {failed && <p role="alert">Настройки действуют до перезагрузки. В браузере не удалось их сохранить.</p>}
  </section>;
}
