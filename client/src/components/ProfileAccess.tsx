import { useState } from "react";
import { useCurrentUser } from "../api/currentUser";
import { useResource, write } from "../data/hooks";

interface Device { id: string; label: string; expires: number; trusted: number; current: number }
interface Network { persistent:boolean; addresses: string[]; active: { address: string; port: number } | null }

export function ProfileAccess() {
  const { user } = useCurrentUser();
  const owner = user?.isAdmin && ["localhost", "127.0.0.1"].includes(location.hostname);
  const network = useResource<Network>(owner ? "/lan" : null);
  const devices = useResource<Device[]>(user ? "/auth/devices" : null);
  const [password, setPassword] = useState("");
  const [key, setKey] = useState("");
  const [error, setError] = useState("");
  async function act(run: () => Promise<void>) {
    setError("");
    try { await run(); } catch (e) { setError(String(e)); }
  }
  function toggle(address: string | null, persistent = false) {
    void act(async () => {
      await write.put("/lan", { address, persistent });
      network.reload();
    });
  }
  const lan = network.data;
  return <section className="card stack profile-access">
    {owner && <>
      <h3>Локальная сеть</h3>
      <p>Включайте только в доверенной сети. HTTP передаёт пароли и игровые данные без шифрования. Временный доступ закроется при перезапуске. Смена хранилища отключает сеть.</p>
      {lan?.active ? <>
        <strong>LAN включена {lan.persistent ? 'с повторным запуском' : 'временно'} · http://{lan.active.address}:{lan.active.port}</strong>
        <button onClick={() => toggle(null)}>Отключить LAN</button>
      </> : lan && <>
        <strong>LAN отключена</strong>
        {!lan.addresses.length && <span>Нет доступного частного адреса IPv4</span>}
        {lan.addresses.map(ip => <div key={ip} className="stack"><button onClick={() => toggle(ip)}>До перезапуска · {ip}</button><button onClick={() => toggle(ip,true)}>Включать при запуске · {ip}</button></div>)}
      </>}
      <h3>Аварийный ключ владельца</h3>
      <p>Храните отдельно от копии. Новый ключ отменяет предыдущий. Для восстановления откройте справку на экране входа.</p>
      <label>Текущий пароль <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
      <button disabled={!password} onClick={() => act(async () => {
        const result = await write.post<{ key: string }>("/auth/recovery/key", { password });
        setPassword("");
        setKey(result.key);
      })}>Создать одноразовый ключ</button>
      {key && <><code>{key}</code><button onClick={() => setKey("")}>Скрыть ключ</button></>}
    </>}
    <h3>Мои устройства</h3>
    {devices.data?.map(device => <div key={device.id} className="stack">
      <strong>{device.current ? "Это устройство" : device.trusted ? "Личное" : "Общее"} · до {new Date(device.expires * 1000).toLocaleString()}</strong>
      <span>{device.label}</span>
      {!device.current && <button onClick={() => act(async () => {
        await write.del("/auth/devices/" + device.id);
        devices.reload();
      })}>Отозвать доступ</button>}
    </div>)}
    {(error || network.error || devices.error) && <p role="alert">{error || network.error || devices.error}</p>}
  </section>;
}
