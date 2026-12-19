export function LocalDraft({ stored, restored }: { stored: boolean; restored?: boolean }) {
  return stored
    ? <p className="draft-note" role="status">{restored ? "Черновик восстановлен." : "Черновик сохранён."} Только в этом браузере и профиле. На других устройствах правка появится после сохранения на сервере.</p>
    : <p className="draft-note" role="alert">Черновик только в открытой форме. Браузер не смог записать его. Сохраните перед уходом.</p>;
}
