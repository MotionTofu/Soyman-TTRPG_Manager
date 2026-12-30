// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { elapsed, useGame, sceneRef, type Inputs } from "./game";
const write = vi.hoisted(() => ({ post: vi.fn(), put: vi.fn() }));
vi.mock("../../data/hooks", () => ({
  write,
  useAfterWrite: () => vi.fn(),
  errorText: String,
  useResource: (path: string) => ({
    data: path?.endsWith("pult")
      ? { document: {}, events: [], revision: 3 }
      : path?.endsWith("stage")
        ? { journal: [], planned: [sceneRef(1, "План")], current: null }
        : null,
  }),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("../../sound/engine", () => ({ useSoundEngineOptional: () => null }));
vi.mock("../../api/currentUser", () => ({ getCachedUser: () => ({ id: 9 }) }));
describe("Пульт", () => {
  it("останавливает отсчёт на перерыве, после игры и вычитает время пауз", () => {
    expect(elapsed(1000, 8000, { paused_at: 6000, paused_ms: 2000 })).toBe(3000);
    expect(elapsed(1000, 9000, { ended_at: 8000, paused_ms: 2000 })).toBe(5000);
    expect(elapsed(1000, 9000, { paused_ms: 2000 })).toBe(6000);
  });
  it("сохраняет прогон и точку локально, оставляет план и журнал оригинала неизменными", async () => {
    const input = { session: { id: 5, status: "planned" }, sessionId: 5, campaign: { id: 12 } } as Inputs;
    const first = renderHook(() => useGame(input));
    act(() => first.result.current.begin());
    await act(async () => {
      await first.result.current.launch(sceneRef(1, "План"));
    });
    act(() => first.result.current.savePoint());
    await act(async () => {
      await first.result.current.note("Мир", "Новое");
    });
    await act(async () => {
      await first.result.current.plan(sceneRef(1, "План"), false);
    });
    first.unmount();
    const { result } = renderHook(() => useGame(input));
    expect(result.current.test).toBe(true);
    expect(result.current.doc.cards[0].name).toBe("Новое");
    expect(result.current.stage.planned).toHaveLength(0);
    act(() => result.current.restore());
    expect(result.current.doc.cards).toHaveLength(0);
    expect(result.current.actual?.name).toBe("План");
    act(() => result.current.exit());
    expect(result.current.stage.planned).toHaveLength(1);
    expect(result.current.stage.journal).toHaveLength(0);
    expect(result.current.state.revision).toBe(3);
    expect(write.post).not.toHaveBeenCalled();
    expect(write.put).not.toHaveBeenCalled();
  });
});
