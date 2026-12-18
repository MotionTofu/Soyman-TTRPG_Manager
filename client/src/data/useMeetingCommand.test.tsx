// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMeetingCommand } from "./useMeetingCommand";
import { write } from "./hooks";

vi.mock("./hooks", () => ({ write: { post: vi.fn() } }));

it("повторяет незавершённую команду и различает две игры в один день", async () => {
  const post = vi.mocked(write.post);
  const { result } = renderHook(useMeetingCommand);
  const draft = { campaign_id:1, date:"2028-02-29", start_time:"10:15" };
  await expect(result.current.submit({ ...draft,date:"2026-02-31" })).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  post.mockRejectedValueOnce(new Error("потерян ответ")).mockResolvedValue({ id:123 });
  await expect(result.current.submit(draft)).rejects.toThrow();
  await result.current.submit(draft);
  await result.current.submit({ ...draft, start_time:"19:45" });
  result.current.complete();
  await result.current.submit(draft);
  const ids = post.mock.calls.map(([,body]) => (body as { command_id:string }).command_id);
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toBe(ids[0]);
  expect(new Set(ids).size).toBe(3);
});
