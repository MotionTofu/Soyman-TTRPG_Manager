import { expect, it } from "vitest";
import type { LinkRow, LinkTarget } from "@shared/relations";
import { droppedTarget, emptyFields, fieldsOf, groupLinks } from "./relationModel";

const self = "character:7";
const peer = { key: "being:1", type: "being", name: "Пётр" };
const targets = new Map<string, LinkTarget>([[peer.key, peer]]);
const out: LinkRow = {
  ...emptyFields,
  key: "r:1",
  from: self,
  to: peer.key,
  label: "Знает",
  visibility: -1,
  description: "Дело у шахты",
  version: "v1",
  origin: "campaign",
};
const back = { ...out, key: "r:2", from: peer.key, to: self, description: "" };
const both = { ...out, key: "n:1", label: "Союзники", mutual: true, description: "" };
const old = { ...out, key: "r:3", ended: true };
const select = (dir: string, q = "") => groupLinks([out, back, both, old], self, targets, q, "", dir, "type", "");

it("группирует по участнику и сохраняет каждое прежнее направление", () => {
  expect(select("")).toEqual([[peer.key, [out, back, both, old]]]);
  expect(select("in", "Петр")).toEqual([[peer.key, [back]]]);
  expect(select("both")).toEqual([[peer.key, [both]]]);
  expect(select("out", "ШАХТЫ")).toEqual([[peer.key, [out]]]);
  expect(select("end")).toEqual([[peer.key, [old]]]);
  expect(fieldsOf(out)).toMatchObject({ visibility: -1, description: out.description });
});

it("при перетаскивании принимает запись справочника и отсекает чужую кампанию", () => {
  const result = { type: "being", id: 1, title: "Имя в поиске" };
  expect(droppedTarget(targets, result, self)).toBe(peer);
  expect(droppedTarget(targets, { ...result, id: 4 }, self)).toBeUndefined();
  expect(droppedTarget(targets, { ...result, type: "compendium_entry" }, self)?.key).toBe("compendium_entry:1");
});
