// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ResourceCatalog } from "./ResourceCatalog";

const {post,del,reload,read} = vi.hoisted(()=>({
  post:vi.fn(), del:vi.fn(), reload:vi.fn(), read:vi.fn()
}));
vi.mock("../api/client",()=>({getAuthToken:()=>"test"}));
vi.mock("../data/hooks",()=>({useResource:read,write:{post,del}}));

function show(joined=false) {
  read.mockReturnValue({reload,data:{more:true,items:[
    {id:2,name:"Карта",source:"folder-id",label:"Диск",member:"a.png",available:false,kind:"folder"},
    {id:8,name:"Копия",source:"single-id",label:"b.png",available:true,kind:"single",primary_id:joined?2:undefined},
  ]}});
  render(<ResourceCatalog />);
}
const click=(name:string)=>fireEvent.click(screen.getByRole("button",{name}));
afterEach(()=>{cleanup();vi.clearAllMocks()});

it("показывает описание отключённой папки и проверяет новый путь по прежнему источнику",async()=>{
  show();
  expect(screen.getByText(/Оригинал недоступен/).textContent).toContain("a.png");
  fireEvent.click(screen.getAllByRole("button",{name:"Привязать заново"})[0]);
  fireEvent.change(screen.getByLabelText("Путь к оригиналу"),{target:{value:"E:/Test"}});
  post.mockResolvedValueOnce({added:0});
  click("Проверить и привязать");
  await waitFor(()=>expect(reload).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledWith("/catalog/connect",{path:"E:/Test",source:"folder-id",rescan:false},expect.anything());
});

it("отправляет команду объединения только после подтверждения",async()=>{
  show();
  fireEvent.click(screen.getAllByRole("button",{name:"Объединить"})[0]);
  fireEvent.click(screen.getAllByRole("button",{name:"Выбрать вторую"})[1]);
  expect(post).not.toHaveBeenCalled();
  click("Подтвердить объединение");
  await waitFor(()=>expect(reload).toHaveBeenCalledOnce());
  expect(post).toHaveBeenCalledWith("/catalog/merge",{primary:2,alias:8});
});

it("сбрасывает страницу поиска, открывает скрытые записи и отменяет объединение",async()=>{
  show(true);
  click("Далее");
  expect(read).toHaveBeenLastCalledWith("/catalog?page=1&expanded=0&q=");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(read).toHaveBeenLastCalledWith("/catalog?page=0&expanded=1&q=");
  click("Разделить");
  await waitFor(()=>expect(reload).toHaveBeenCalledOnce());
  expect(del).toHaveBeenCalledWith("/catalog/merge/8");
});
