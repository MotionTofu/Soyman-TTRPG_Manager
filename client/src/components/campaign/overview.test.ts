// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { CAMPAIGN_PASSPORT_FIELDS } from "../../settingWorld";
import type { CampaignGrouped, StorySecret } from "../../types";
import { changes, core, legacy, params, target } from "./overview";

import { readLines } from "./lines";

describe("Обзор кампании", () => {
  it("каждое исходное поле доступно ровно в одном разделе", () => {
    const keys = [...core,...legacy].map(f => f.key).concat(params.map(([k]) => k));
    expect(keys.sort()).toEqual([...CAMPAIGN_PASSPORT_FIELDS.map(f => f.key),"regularity"].sort());
    expect(core.map(f => f.key)).toEqual(["promise","premise","activity","stakes"]);
  });
  it("отправляет только изменения, включая явную очистку", () => {
    expect(changes({background:"Давно",stakes:"Долг",promise:"Цель"},{promise:" Цель ",stakes:"",intro:"Текст"}))
      .toEqual({passport:{stakes:"",intro:"Текст"},before:{stakes:"Долг",intro:""}});
  });
  it("берёт нераскрытые нити из кампании и приключений", () => {
    const story = {own:[{id:1,kind:"thread"},{id:2,kind:"secret"}],groups:[{items:[
      {id:3,kind:"thread",state:{revealed:1}},{id:4,kind:"thread",state:{revealed:0}}]}]} as CampaignGrouped<StorySecret>;
    expect(readLines(undefined,story).filter(l=>l.status===0).map(s => s.id)).toEqual([1,4]);
  });
  it("открывает исходную статью в своём сеттинге", () => {
    expect(target("entry:19",7)[1]).toBe("/settings/7?tab=Мир&entry=19");
  });
});
