// Только пространство имён настроек. Право на данные проверяет сервер.
export function profileScope(token = currentToken()): string | null {
  try {
    const part = token?.split(".")[1];
    if (!part) return null;
    const { profile, id, role } = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return /^[a-f0-9]{64}$/.test(profile) && Number.isSafeInteger(id) && ["gm", "player"].includes(role)
      ? `${profile}:${role}:${id}` : null;
  } catch { return null; }
}

function currentToken() {
  try { return sessionStorage.getItem("rpgManagerAuthToken") ?? localStorage.getItem("rpgManagerAuthToken"); }
  catch { return null; }
}

// До перезагрузки окно остаётся в исходном профиле даже при смене входа в соседнем.
export const localProfile = profileScope();
