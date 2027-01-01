import {DeskPage} from "./library/DeskPage";
import {useWorkspace} from "./library/workspace";
import { ActionMenu } from "../components/ActionMenu";
import {useEffect,useMemo,useRef,useState} from "react";
import {useQueries} from "@tanstack/react-query";
import {Link,Navigate,useLocation,useNavigate,useParams,useSearchParams} from "react-router-dom";
import {readOnce} from "../data/imperative";
import {attemptWithNotice} from "../data/notices";
import {resourceQuery,useAction,useResource,write} from "../data/hooks";
import {getCachedUser} from "../api/currentUser";
import {PageFrame} from "../components/PageFrame";
import {SectionBackground} from "../components/SectionBackground";
import {Modal} from "../components/Modal";
import {NavIcon} from "../components/NavIcons";
import {LoadErrorCard,ListSkeleton} from "../components/Loadable";
import {useConfirm} from "../hooks/useConfirm";
import {MasteringShelf} from "../components/mastering/MasteringShelf";
import {MasteringReader} from "../components/mastering/MasteringReader";
import {MasteringBookForm} from "../components/mastering/MasteringBookForm";
import {ShelfWorkbookSelect} from "../components/workbooks/ShelfWorkbookSelect";
import {WORKBOOK_AFFECTS} from "../components/workbooks/model";
import type {WorkbookDockState} from "../components/workbooks/WorkbookDock";
import type {MasteringDraft} from "../components/mastering/masteringTypes";
import {LIBRARY_AFFECTS,type LibraryBook,type LibraryCatalog,type LibraryDepartment,type LibraryShelf} from "../components/mastering/libraryTypes";
import type {MasteringSection,System} from "../types";
import "./mastering-library.css";
import "./book-library.css";
import {LibraryWorkbooks} from "./WorkbooksPage";
import {LibraryMisc} from "./LibraryMisc";
import {bookReadingProgress} from "../components/mastering/bookReadingProgress";
import {formatDateKeyRu} from "../utils/date";

const FORMAT_LABEL:Record<LibraryBook["format"],string>={pdf:"PDF",markdown:"Маркдаун",workbook:"Тетрадь"};

/** «Продолжить чтение» — главный блок читального зала (макет «Д» Roll-Library, §5). */
function ContinueReading({book,cover,onOpen}:{book:LibraryBook|undefined;cover:string|undefined;onOpen:()=>void}){
 const progress=book&&bookReadingProgress(book);
 if(!book)return <section className="library-room-intro d-focal"><h2 className="d-plate">Продолжить чтение</h2><p>Открой книгу — здесь появится место, на котором ты остановился.</p></section>;
 return <section className="library-room-intro library-continue d-focal">
  <span className="library-continue__cover">{cover?<img src={cover} alt=""/>:<NavIcon name="book"/>}</span>
  <div className="library-continue__text"><h2 className="d-plate">Продолжить чтение</h2><h3>{book.title}</h3><p className="d-mono">{[FORMAT_LABEL[book.format],progress?.label,book.last_opened?`открыто ${formatDateKeyRu(book.last_opened.slice(0,10))}`:null].filter(Boolean).join(" · ")}</p>{progress&&<progress className="library-progress" max={1} value={progress.ratio} aria-label={progress.label}/>}</div>
  <button className="d-btn d-btn--primary" onClick={onOpen}>Читать дальше</button>
 </section>;
}

const EMPTY_BOOKS:LibraryBook[]=[],EMPTY_DEPARTMENTS:LibraryDepartment[]=[],EMPTY_SHELVES:LibraryShelf[]=[],EMPTY_SYSTEMS:System[]=[];
const collator=new Intl.Collator("ru",{numeric:true,sensitivity:"base"});
function shelfView(shelf:LibraryShelf):MasteringSection{return {...shelf,category:"prep",system_id:null,created_at:""};}

export function BookLibraryPage(){
 const [params,setParams]=useSearchParams(),navigate=useNavigate(),location=useLocation(),run=useAction();
 const [confirmDialog,confirm]=useConfirm();
 const tabBar=useRef<HTMLDivElement>(null);
 const workspace=useWorkspace();
 const tab=params.get("tab");
 const desk=!params.has("legacy")&&!params.has("department")&&tab!=="misc"&&tab!=="workbooks"&&workspace.ready;

 const catalogTab=tab==="workbooks"||tab==="misc"?tab:null;
 const department=params.get("department")??"room",selectedId=Number(params.get("book"))||null;
 useEffect(()=>{
  const bar=tabBar.current,active=bar?.querySelector(".active");
  if(bar&&active&&bar.scrollWidth>bar.clientWidth)active.scrollIntoView({block:"nearest",inline:"nearest"});
 },[catalogTab,department]);
 const [query,setQuery]=useState(params.get("department")?params.get("q")??"":"");
 const [format,setFormat]=useState(""),[system,setSystem]=useState(""),[notesOnly,setNotesOnly]=useState(false),[filtersOpen,setFiltersOpen]=useState(false);
 const [pages,setPages]=useState(1),[dragged,setDragged]=useState<number|null>(null);
 // Тетрадь у края живёт здесь, а не в читалке: при переходе к другой книге она остаётся открытой на том же листе.
 const [workbookDock,setWorkbookDock]=useState<WorkbookDockState|null>(null);
 const [organization,setOrganization]=useState<{kind:"department"|"shelf";id:number|null;name:string;department:number|null;position:number;workbook?:number|null}|null>(null);
 const [draft,setDraft]=useState<MasteringDraft|null>(null),[draftDepartment,setDraftDepartment]=useState<number|null>(null);
 const [placement,setPlacement]=useState<LibraryBook|null>(null),[placementDepartment,setPlacementDepartment]=useState<number|null>(null),[placementShelf,setPlacementShelf]=useState<number|null>(null),[placementCover,setPlacementCover]=useState("");
 const upload=useRef<HTMLInputElement>(null),order=useRef<number[]>((location.state as {library?:{order:number[]}}|null)?.library?.order??[]),scroll=useRef(0);
 const departmentQuery=useResource<LibraryDepartment[]>("/book-library/departments"),shelfQuery=useResource<LibraryShelf[]>("/book-library/shelves");
 const departments=departmentQuery.data??EMPTY_DEPARTMENTS,shelves=shelfQuery.data??EMPTY_SHELVES,systems=useResource<System[]>("/systems").data??EMPTY_SYSTEMS;
 const filter=new URLSearchParams({limit:"100"});if(desk)filter.set("include_unplaced","1");if(!desk&&query.trim())filter.set("q",query.trim());else if(department!=="room")filter.set("department",department);
 if(!desk){if(format)filter.set("format",format);if(system)filter.set("system",system);if(notesOnly)filter.set("notes","1");}
 const first=useResource<LibraryCatalog>(catalogTab?null:`/book-library/books?${filter}`,{keepPrevious:true});
 const pageCount=desk?Math.ceil((first.data?.total||0)/100):pages;
 const additional=useQueries({queries:Array.from({length:catalogTab?0:Math.max(0,pageCount-1)},(_,i)=>resourceQuery<LibraryCatalog>(`/book-library/books?${filter}&offset=${(i+1)*100}`))});
 const books=useMemo(()=>[...(first.data?.books??EMPTY_BOOKS),...additional.flatMap(page=>page.data?.books??EMPTY_BOOKS)],[first.data,additional]);
 const selection=useResource<LibraryBook>(selectedId?`/book-library/books/${selectedId}`:null);
 const selected=selection.data?.id===selectedId?selection.data:undefined;
 useEffect(()=>{if(!selectedId)setWorkbookDock(null);},[selectedId]);
 const neighbors=useResource<{previous:LibraryBook|null;next:LibraryBook|null}>(selectedId?`/book-library/books/${selectedId}/neighbors`:null).data;
 const recent=useResource<LibraryCatalog>(!catalogTab&&department==="room"&&!query?"/book-library/books?recent=1&limit=12":null).data?.books??EMPTY_BOOKS;
 const pins=useResource<LibraryCatalog>(!catalogTab&&department==="room"&&!query?"/book-library/books?bookmarked=1&limit=100":null).data?.books??EMPTY_BOOKS;
 const coverBooks=[...books,...pins,...recent];
 const coversNeeded=[...new Set(coverBooks.flatMap(book=>/^soyman:resource\/([0-9a-f-]{36})$/i.exec(book.cover_image??"")?.[1]??[]))];
 const resolved=useResource<{uid:string;file_url:string|null}[]>(coversNeeded.length?`/resources/resolve?uids=${coversNeeded.join(",")}`:null);
 const covers=new Map<string,string>();for(const book of coverBooks){if(!book.cover_image)continue;if(!book.cover_image.startsWith("soyman:"))covers.set(book.cover_image,book.cover_image);else{const image=resolved.data?.find(image=>book.cover_image!.endsWith(image.uid));if(image?.file_url)covers.set(book.cover_image,image.file_url);}}
 
 const bookmarked=new Set([...books,...pins,...recent].filter(book=>book.bookmarked).map(book=>book.id));
 const firstReady=!!first.data,selectionReady=!!selected;
 const currentSelection=useRef(selected);currentSelection.current=selected;
 const redirectContext=useRef({selected,params,books});redirectContext.current={selected,params,books};
 useEffect(()=>{setPages(1);},[department,query,format,system,notesOnly]);
 useEffect(()=>{if(params.has("reference")||!selectedId||!currentSelection.current)return;void run(()=>write.put(`/book-library/books/${selectedId}/state`,{opened:true}),{affects:[{path:"/book-library/books?recent=1"}],retry:false});},[selectedId,selectionReady,run,params]);
 useEffect(()=>{
  const {selected,params,books}=redirectContext.current;
  if(selected?.format==="workbook"){navigate(`/workbooks/${selected.source_id}`,{replace:true});return;}
  if(selected?.source_type!=="resource"||(selected.format!=="pdf"&&params.get("notes")==="1"))return;
  const position=selected.position.page;const search=selected.format==="pdf"&&typeof position==="number"?`?page=${position}${params.get("notes")==="1"?"&notes=1":""}`:params.get("notes")==="1"?"?notes=1":"";
  const from=new URLSearchParams(params);from.delete("book");from.delete("notes");
  navigate(`/resources/${selected.source_id}/${selected.format==="pdf"?"read":"markdown-file"}${search}`,{replace:true,state:{from:`/mastering?${from}`,library:{bookId:selected.id,order:order.current.length?order.current:books.filter(b=>b.shelf_id===selected.shelf_id&&b.department_id===selected.department_id).sort((a,b)=>collator.compare(a.title,b.title)).map(b=>b.id),position:selected.position}}});
 },[selected?.id,selected?.source_type,navigate]);
 useEffect(()=>{
  if(!firstReady)return;const user=getCachedUser()?.id??"gm",key=`masteringBookBookmarks:${user}`,marker=`libraryBookmarksImported:${user}`;
  if(localStorage.getItem(marker))return;let ids:unknown;try{ids=JSON.parse(localStorage.getItem(key)??"[]");}catch{return;}
  if(!Array.isArray(ids))return;const source_ids=ids.filter(id=>Number.isInteger(id)&&id>0);let active=true;
  void run(()=>write.post<{imported:string[]}>("/book-library/legacy-bookmarks",{source_ids}),{affects:LIBRARY_AFFECTS,retry:false}).then(result=>{if(active&&result){localStorage.setItem(marker,JSON.stringify(result.imported));}});return()=>{active=false;};
 },[firstReady,run]);
 useEffect(()=>{if(!selectedId)requestAnimationFrame(()=>{const node=document.querySelector<HTMLElement>(".app-content");if(node)node.scrollTop=scroll.current;});},[selectedId]);
 function changeDepartment(value:string){const next=new URLSearchParams();next.set("department",value);setParams(next);setQuery("");}
 function openBook(id:number,ids:number[],notes=false){scroll.current=document.querySelector<HTMLElement>(".app-content")?.scrollTop??0;order.current=ids;const next=new URLSearchParams(params);next.set("book",String(id));if(notes)next.set("notes","1");else next.delete("notes");if(query)next.set("q",query);setParams(next);}
 function closeBook(){selection.reload();const next=new URLSearchParams(params);next.delete("book");next.delete("notes");next.delete("reference");setParams(next);}
 async function saveOrganization(){if(!organization?.name.trim())return;const endpoint=organization.kind==="department"?"departments":"shelves";const body={name:organization.name.trim(),position:organization.position,...(organization.kind==="shelf"?{department_id:organization.department}:{})};const saved=await run(()=>organization.id?write.put(`/book-library/${endpoint}/${organization.id}`,body):write.post<{id:number}>(`/book-library/${endpoint}`,body),{affects:LIBRARY_AFFECTS,retry:false});if(saved===undefined)return;
 const shelfId=organization.id??(saved as {id?:number}|null)?.id;if(organization.kind==="shelf"&&organization.workbook!==undefined&&shelfId&&await run(()=>write.put(`/workbooks/shelves/${shelfId}`,{instance_id:organization.workbook}),{affects:WORKBOOK_AFFECTS,retry:false})===undefined)return;setOrganization(null);}
 async function deleteOrganization(){if(!organization?.id||!await confirm({message:`Удалить «${organization.name}»? Книги сохранятся в библиотеке.`,confirmLabel:"Удалить",danger:true}))return;const result=await run(()=>write.del(`/book-library/${organization.kind==="department"?"departments":"shelves"}/${organization.id}`),{affects:LIBRARY_AFFECTS});if(result!==undefined){if(organization.kind==="department")changeDepartment("room");setOrganization(null);}}
 async function moveBook(id:number,shelfId:number|null,departmentId?:number|null){const moved=await run(()=>write.put(`/book-library/books/${id}`,{shelf_id:shelfId,...(departmentId===undefined?{}:{department_id:departmentId})}),{affects:LIBRARY_AFFECTS});if(moved!==undefined)setDragged(null);}
 function newBook(shelf?:LibraryShelf){setDraftDepartment(shelf?.department_id??(department!=="room"&&department!=="none"?Number(department):null));setDraft({category:"prep",title:"",content:"",system_id:null,section_id:shelf?.id??null,cover_image:null});}
 async function saveBook(value:MasteringDraft){const created=await run(()=>write.post<LibraryBook>("/book-library/articles",{...value,department_id:draftDepartment,shelf_id:value.section_id}),{affects:LIBRARY_AFFECTS,retry:false});return created!==undefined;}
 async function importFile(file:File|undefined){if(!file)return;const data=new FormData();data.append("file",file);data.append("name",file.name.replace(/\.(pdf|md|zip)$/i,""));data.append("scope","global");if(/\.(md|zip)$/i.test(file.name))data.append("type","markdown");const created=await run(()=>write.post<{id:number}>(/\.zip$/i.test(file.name)?"/resources/markdown-bundle":"/resources",data,{timeoutMs:120000}),{affects:[{kind:"resource"}],retry:false});if(!created)return;await attemptWithNotice("Разместить загруженную книгу",async()=>{const result=await readOnce<LibraryCatalog>(`/book-library/books?source_type=resource&source_id=${created.id}`);const book=result?.books.find(book=>book.source_type==="resource"&&book.source_id===created.id);if(book&&department!=="room")await moveBook(book.id,null,department==="none"?null:Number(department));});}
 function showPlacement(book:LibraryBook){setPlacement(book);setPlacementDepartment(book.department_id);setPlacementShelf(book.shelf_id);setPlacementCover(book.cover_image??"");}
 async function savePlacement(){if(!placement)return;const result=await run(()=>write.put(`/book-library/books/${placement.id}`,{department_id:placementDepartment,shelf_id:placementShelf,cover_image:placementCover||null}),{affects:LIBRARY_AFFECTS,retry:false});if(result!==undefined)setPlacement(null);}
 async function uploadCover(file:File|undefined){if(!file||!placement)return;const data=new FormData();data.append("file",file);data.append("name",`Обложка · ${placement.title}`);data.append("scope","global");data.append("category","image");const uploaded=await run(()=>write.post<{uid:string}>("/resources",data),{affects:[{kind:"resource"}],retry:false});if(uploaded)setPlacementCover(`soyman:resource/${uploaded.uid}`);}
 const visibleShelves=shelves.filter(shelf=>query.trim()||department==="room"||department==="none"&&shelf.department_id==null||shelf.department_id===Number(department));
 const effectiveOrder=order.current.length?order.current:books.filter(book=>book.shelf_id===selected?.shelf_id&&book.department_id===selected?.department_id).sort((a,b)=>collator.compare(a.title,b.title)).map(book=>book.id);
 const index=selectedId?effectiveOrder.indexOf(selectedId):-1;
 const legacySections=shelves.filter(shelf=>shelf.legacy_section_id!=null).map(shelf=>({...shelfView(shelf),id:shelf.legacy_section_id!}));
 const sectionFormViews=shelves.filter(shelf=>shelf.department_id===draftDepartment).map(shelfView);
 const markdownInline=selected?.source_type==="resource"&&selected.format==="markdown"&&params.get("notes")==="1";
 const filtersActive=!!query.trim()||!!format||!!system||notesOnly;
 const shelfProps=(items:LibraryBook[])=>({books:items,search:filtersActive,covers,bookmarked,dragging:dragged,dragOver:false,onDrag:setDragged,onDrop:(shelfId:number|null)=>{if(dragged)void moveBook(dragged,shelfId);},onOpen:(id:number,ids:number[])=>openBook(id,ids),onNotes:(id:number,ids:number[])=>openBook(id,ids,true),onBookSettings:(id:number)=>{const book=[...books,...recent,...pins].find(book=>book.id===id);if(book)showPlacement(book);}});
 return <PageFrame section="mastering" title="Библиотека" className={`mastering-page mastering-library${selectedId?" is-reading":""}`}>
 {confirmDialog}<SectionBackground/>
 {!selectedId&&workspace.loading&&<ListSkeleton variant="paragraph"/>}
 {!selectedId&&desk&&<><DeskPage store={workspace} books={books} covers={covers} openBook={openBook} shelves={shelves} deps={departments} systems={systems} settings={showPlacement} article={()=>newBook()} upload={()=>upload.current?.click()} organize={(kind,id)=>{const entry=(kind==="shelf"?shelves:departments).find(x=>x.id===id);setOrganization({kind,id:id??null,name:entry?.name??"",position:entry?.position??(kind==="shelf"?shelves:departments).length,department:shelves.find(x=>x.id===id)?.department_id??null})}}/>
 <input ref={upload} type="file" accept=".pdf,.md,.zip" hidden multiple onChange={event=>{const files=Array.from(event.target.files||[]);event.target.value="";void (async()=>{for(const file of files)await importFile(file);first.reload()})()}}/></>}
 {!selectedId&&!desk&&!workspace.loading&&<>
 {workspace.error&&<p role="alert">{workspace.error}</p>}
 {workspace.ready&&<Link to="/mastering">← Обзор Библиотеки</Link>}
 <div className="d-tabbed"><div ref={tabBar} className="tabs d-tabs library-departments" aria-label="Подразделы библиотеки"><button className={!catalogTab&&department==="room"?"active":""} onClick={()=>changeDepartment("room")}>Читальный зал</button>{departments.map(item=><button key={item.id} className={!catalogTab&&department===String(item.id)?"active":""} onClick={()=>changeDepartment(String(item.id))}>{item.name}</button>)}<button className={!catalogTab&&department==="none"?"active":""} onClick={()=>changeDepartment("none")}>Без подраздела</button><button type="button" className={catalogTab==="workbooks"?"active":""} aria-pressed={catalogTab==="workbooks"}
   onClick={()=>setParams({tab:"workbooks"})}>Тетради</button>
 <button type="button" className={catalogTab==="misc"?"active":""} aria-pressed={catalogTab==="misc"}
   onClick={()=>setParams({tab:"misc"})}>Разное</button><button aria-label="Создать подраздел" onClick={()=>setOrganization({kind:"department",id:null,name:"",department:null,position:departments.length})}>+</button></div>
 <div className="library-sheet d-sheet">
 {catalogTab==="workbooks"?<LibraryWorkbooks/>:catalogTab==="misc"?<LibraryMisc/>:<>
 <div className="mastering-toolbar"><label className="mastering-search"><NavIcon name="search"/><input type="search" aria-label="Поиск по всем книгам" placeholder="Найти в книгах и заметках…" value={query} onChange={event=>setQuery(event.target.value)}/></label><button onClick={()=>setFiltersOpen(!filtersOpen)}>Фильтры</button><button onClick={()=>upload.current?.click()}>Загрузить PDF / .md</button><button onClick={()=>setOrganization({kind:"shelf",id:null,name:"",department:department==="room"||department==="none"?null:Number(department),position:shelves.length})}>+ Полка</button><ActionMenu className="library-menu">
   <summary className="d-btn" aria-label="Действия библиотеки">⋯</summary>
   <div className="library-menu__items">
    <button type="button" onClick={() => { newBook();}}>Книга без файла…</button>
    <button type="button" onClick={() => { setOrganization({kind:"department",id:null,name:"",department:null,position:departments.length});}}>Подраздел…</button>
    <Link to="/archive">Показать архив</Link>
   </div>
  </ActionMenu><input ref={upload} type="file" accept=".pdf,.md,.zip" hidden onChange={event=>{void importFile(event.target.files?.[0]);event.target.value="";}}/></div>
 {department!=="room"&&department!=="none"&&<button className="library-department-settings" onClick={()=>{const item=departments.find(item=>item.id===Number(department));if(item)setOrganization({kind:"department",id:item.id,name:item.name,position:item.position,department:null});}}>Настройки подраздела</button>}
 {filtersOpen&&<div className="mastering-filters"><label>Формат<select value={format} onChange={e=>setFormat(e.target.value)}><option value="">Все</option><option value="pdf">PDF</option><option value="markdown">Маркдаун</option><option value="workbook">Тетрадь</option></select></label><label>Система<select value={system} onChange={e=>setSystem(e.target.value)}><option value="">Все</option><option value="none">Без системы</option>{systems.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label><input type="checkbox" checked={notesOnly} onChange={e=>setNotesOnly(e.target.checked)}/>С заметками</label></div>}
 {first.error&&<LoadErrorCard message={first.error} onRetry={first.reload}/>} {first.loading&&!first.data&&<ListSkeleton variant="tiles"/>}
 <div className="mastering-shelves">
 {department==="room"&&!filtersActive&&<><ContinueReading book={recent[0]} cover={recent[0]?.cover_image?covers.get(recent[0].cover_image):undefined} onOpen={()=>openBook(recent[0].id,recent.map(book=>book.id))}/>{!!pins.length&&<MasteringShelf shelf={null} title="Закладки" shelfKey="pins" {...shelfProps(pins)} onAdd={()=>newBook()}/>} {!!recent.length&&<MasteringShelf shelf={null} title="Недавно открытые" shelfKey="recent" {...shelfProps(recent)} onAdd={()=>newBook()}/>}<h2 className="library-all-label">Все полки</h2></>}
 {visibleShelves.map(shelf=>{const items=books.filter(book=>book.shelf_id===shelf.id);if(filtersActive&&!items.length)return null;return <MasteringShelf key={shelf.id} shelf={shelfView(shelf)} {...shelfProps(items)} categoryLabel={department==="room"?departments.find(d=>d.id===shelf.department_id)?.name:undefined} initialDescending={!!shelf.descending} onSort={descending=>{void run(()=>write.put(`/book-library/shelves/${shelf.id}`,{descending}),{affects:LIBRARY_AFFECTS});}} onAdd={()=>newBook(shelf)} onEditShelf={()=>setOrganization({kind:"shelf",id:shelf.id,name:shelf.name,department:shelf.department_id,position:shelf.position})}/>;})}
 {!!books.filter(book=>book.shelf_id==null).length&&<MasteringShelf shelf={null} {...shelfProps(books.filter(book=>book.shelf_id==null))} onAdd={()=>newBook()}/>}
 {!books.length&&!first.loading&&<p>Здесь пока нет книг. Добавь книгу или загрузи файл.</p>}
 {first.data&&books.length<first.data.total&&<button onClick={()=>setPages(pages+1)}>Загрузить ещё · {first.data.total-books.length}</button>}
 </div>
 </>}
 </div></div>
 </>}
 {selection.error&&<LoadErrorCard message={selection.error} action={<button onClick={closeBook}>На полку</button>}/>}
 {selectedId&&!selected&&!selection.error&&<ListSkeleton variant="paragraph"/>}
 {selected&&(selected.source_type==="mastering"||markdownInline)&&<MasteringReader key={selected.key} book={{...selected,id:selected.source_id}} previousBook={books.find(book=>book.id===effectiveOrder[index-1])??neighbors?.previous??undefined} nextBook={books.find(book=>book.id===effectiveOrder[index+1])??neighbors?.next??undefined} onNavigate={id=>openBook(id,effectiveOrder)} sections={legacySections} systems={systems} onClose={closeBook} onArchive={async()=>{if(!await confirm({message:`Отправить «${selected.title}» в архив?`,confirmLabel:"В архив",danger:true}))return;const archived=await run(()=>write.del(`/${selected.source_type==="mastering"?"mastering":"resources"}/${selected.source_id}`),{affects:LIBRARY_AFFECTS});if(archived!==undefined)closeBook();}} libraryBook={selected} workbook={workbookDock} onWorkbook={setWorkbookDock} openNotes={params.get("notes")==="1"}/>}
 {draft&&<MasteringBookForm initial={draft} hideCategory placementOptions={{departments,department:draftDepartment,onChange:setDraftDepartment}} systems={systems} sections={sectionFormViews} onSubmit={saveBook} onClose={()=>setDraft(null)}/>}
 {organization&&<Modal ariaLabel={organization.kind==="department"?"Подраздел библиотеки":"Полка"} onClose={()=>setOrganization(null)}><form className="stack library-org-form" onSubmit={e=>{e.preventDefault();void saveOrganization();}}><h2>{organization.kind==="department"?"Подраздел":"Полка"}</h2>{organization.kind==="department"&&<small>Для вложенного подраздела укажите путь через /, например «Правила / Системы».</small>}<label>Название<input required value={organization.name} onChange={e=>setOrganization({...organization,name:e.target.value})}/></label>{organization.kind==="shelf"&&<label>Подраздел<select value={organization.department??""} onChange={e=>setOrganization({...organization,department:e.target.value?Number(e.target.value):null})}><option value="">Без подраздела</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}{organization.kind==="shelf"&&<ShelfWorkbookSelect shelfId={organization.id} value={organization.workbook} onChange={workbook=>setOrganization({...organization,workbook})}/>}<label>Порядок<input type="number" min="0" value={organization.position} onChange={e=>setOrganization({...organization,position:Number(e.target.value)})}/></label><div className="mastering-form-actions">{organization.id&&<button type="button" onClick={()=>void deleteOrganization()}>Удалить</button>}<button type="button" onClick={()=>setOrganization(null)}>Отмена</button><button className="primary">Сохранить</button></div></form></Modal>}
 {placement&&<Modal ariaLabel="Размещение и обложка" onClose={()=>setPlacement(null)}><form className="stack" onSubmit={e=>{e.preventDefault();void savePlacement();}}><h2>{placement.title}</h2><label>Подраздел<select value={placementDepartment??""} onChange={e=>{setPlacementDepartment(e.target.value?Number(e.target.value):null);setPlacementShelf(null);}}><option value="">Без подраздела</option>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label><label>Полка<select value={placementShelf??""} onChange={e=>setPlacementShelf(e.target.value?Number(e.target.value):null)}><option value="">Без полки</option>{shelves.filter(s=>s.department_id===placementDepartment).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Обложка<input value={placementCover} placeholder="Ссылка на изображение" onChange={e=>setPlacementCover(e.target.value)}/></label><label>Загрузить обложку<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={e=>void uploadCover(e.target.files?.[0])}/></label><div className="mastering-form-actions"><button type="button" onClick={()=>setPlacement(null)}>Отмена</button><button className="primary">Сохранить</button></div></form></Modal>}
 </PageFrame>;
}

/** `/mastering/:id` — адрес статьи по её номеру (граф «Открыть страницу», старые
 *  ссылки). Читалка открывает книгу по номеру книги, а не статьи: ищем книгу
 *  по источнику и уходим на `/mastering?book=…`. */
export function MasteringArticleRedirect(){
 const {id}=useParams();
 const found=useResource<LibraryCatalog>(`/book-library/books?source_type=mastering&source_id=${Number(id)}&include_unplaced=1`);
 if(found.loading)return <ListSkeleton variant="paragraph" label="Открываем книгу"/>;
 const book=found.data?.books[0];
 return <Navigate to={book?`/mastering?book=${book.id}`:"/mastering"} replace/>;
}
