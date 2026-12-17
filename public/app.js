"use strict";
/* Daily task report: client. Talks to /api/auth, /api/state, /api/act and /api/admin. */
const $=(s,r=document)=>r.querySelector(s);
const STAT={todo:"To do",doing:"In progress",done:"Done"};
const ORDER=["todo","doing","done"];
const PALETTE=["#3B82F6","#E0568A","#E58E26","#2FA37A","#8B6FD6","#12A4B8","#C9553D","#7A8B2E"];
const PRIO={low:"Low",normal:"Normal",high:"High"};
const VIEWS=["board","report","history","users"];
const REMIND_OPTS=[["none","No reminder"],["0","At due time"],["15","15 minutes before"],["60","1 hour before"],["1440","1 day before"]];

/* ---------- helpers ---------- */
function h(tag,props,...kids){
  const e=document.createElement(tag);
  for(const [k,v] of Object.entries(props||{})){
    if(v==null||v===false) continue;
    if(k==="class") e.className=v;
    else if(k==="text") e.textContent=v;
    else if(k==="dataset") Object.assign(e.dataset,v);
    else if(k.startsWith("on")) e.addEventListener(k.slice(2),v);
    else e.setAttribute(k,v===true?"":String(v));
  }
  for(const c of kids.flat(Infinity)){ if(c==null||c===false) continue; e.append(c.nodeType?c:document.createTextNode(String(c))); }
  return e;
}
const safeColor=c=>/^#[0-9a-fA-F]{6}$/.test(c||"")?c:"#64748B";
function pdot(color){const d=h("span",{class:"dot"});d.style.setProperty("--pc",safeColor(color));return d;}
const pad=n=>String(n).padStart(2,"0");
const dkey=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const keyOf=iso=>dkey(new Date(iso));
const todayKey=()=>dkey(new Date());
const parseKey=k=>{const [y,m,d]=k.split("-").map(Number);return new Date(y,m-1,d);};
const addDays=(k,n)=>{const d=parseKey(k);d.setDate(d.getDate()+n);return dkey(d);};
const endOfDay=k=>{const d=parseKey(k);d.setHours(23,59,59,999);return d;};
const fmtDay=k=>parseKey(k).toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long",year:"numeric"});
const fmtDayShort=k=>parseKey(k).toLocaleDateString(undefined,{weekday:"short",day:"numeric",month:"short"});
const fmtTime=iso=>new Date(iso).toLocaleTimeString(undefined,{hour:"2-digit",minute:"2-digit",hour12:false});
const nowIso=()=>new Date().toISOString();
const dueInput=iso=>{if(!iso)return "";const d=new Date(iso);return isNaN(d)?"":`${dkey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;};
const fmtDue=iso=>{const d=new Date(iso);const o={day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false};if(d.getFullYear()!==new Date().getFullYear())o.year="numeric";return d.toLocaleString(undefined,o);};
const initials=n=>(n||"?").trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase();
function store(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v);}catch(_){return null;}}

/* ---------- state ---------- */
let me=null,users=new Map(),projects=new Map(),tasks=new Map(),notes=new Map();
let ready=false,lastRaw="";
const ui={view:"board",project:store("dtr.project")||"all",mineOnly:false,date:todayKey(),repUser:null,showArchived:false,doneAll:false,refocusAdd:false,
  hist:{project:"all",person:"all",q:"",kind:"all",limit:150}};
let dragId=null,toastTimer=null,noteTimer=null,lastSig="",alertsInit=false,modalOpen=0;
const seenAlerts=new Set();

const userName=id=>users.get(id)?.name||"Someone";
const projectList=(withArchived)=>[...projects.values()].filter(p=>withArchived||!p.archived).sort((a,b)=>(a.order||0)-(b.order||0));
const projName=id=>projects.get(id)?.name||"Unknown project";
const projColor=id=>projects.get(id)?.color;
const isAdmin=()=>me&&me.role==="admin";
const canManage=p=>p&&(isAdmin()||p.ownerId===me.id);
const peopleIn=pid=>{const p=projects.get(pid);if(!p)return [];const ids=[p.ownerId,...p.members];return [...new Set(ids)].map(i=>users.get(i)).filter(Boolean);};

function toast(msg){
  document.querySelectorAll(".toast").forEach(n=>n.remove());
  const t=h("div",{class:"toast",role:"status",text:msg});document.body.append(t);
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.remove(),3600);
}

/* ---------- api ---------- */
async function api(path,body){
  const res=await fetch(path,{method:body?"POST":"GET",headers:body?{"content-type":"application/json"}:{},credentials:"same-origin",body:body?JSON.stringify(body):undefined});
  let data={};try{data=await res.json();}catch(_){}
  if(res.status===401&&!path.startsWith("/api/auth")){me=null;ready=false;showLogin();throw new Error("Please sign in.");}
  if(!res.ok) throw new Error(data.error||`Request failed (${res.status})`);
  return data;
}
async function act(body){
  try{const r=await api("/api/act",body);await loadState(true);return r;}
  catch(e){if(e.message!=="Please sign in.")toast(e.message);try{await loadState(true);}catch(_){}return null;}
}
function apply(s){
  me=s.me;
  users=new Map(s.users.map(u=>[u.id,u]));
  projects=new Map(s.projects.map(p=>[p.id,p]));
  const logs=new Map();
  s.events.forEach(e=>{if(!logs.has(e.taskId))logs.set(e.taskId,[]);logs.get(e.taskId).push(e);});
  tasks=new Map(s.tasks.map(t=>[t.id,{...t,log:logs.get(t.id)||[]}]));
  notes=new Map(s.notes.map(n=>[n.userId+"|"+n.day,n]));
  if(!ui.repUser||!users.has(ui.repUser)) ui.repUser=me.id;
  if(!isAdmin()) ui.repUser=me.id;
}
async function loadState(force){
  const res=await fetch("/api/state",{credentials:"same-origin"});
  if(res.status===401){me=null;ready=false;showLogin();return;}
  const text=await res.text();
  if(!res.ok) throw new Error("Could not load your data.");
  if(!force&&text===lastRaw) return;
  lastRaw=text;apply(JSON.parse(text));ready=true;render();
}

/* ---------- time-based logic ---------- */
function dueClass(t,now){
  if(!t.due||t.deleted||t.status==="done") return "";
  const d=new Date(t.due);if(isNaN(d)) return "";
  if(now>=d.getTime()) return "overdue";
  return dkey(d)===dkey(new Date(now))?"today":"later";
}
const mineTask=t=>t.assigneeId===me.id||(!t.assigneeId&&t.createdBy===me.id);
function alertOf(t,now){
  if(t.deleted||t.status==="done"||!t.due||t.remind==null||!mineTask(t)) return null;
  const due=new Date(t.due).getTime();if(isNaN(due)) return null;
  if(t.snoozeUntil&&now<new Date(t.snoozeUntil).getTime()) return null;
  if(now>=due) return {kind:"overdue",due};
  if(now>=due-t.remind*60000) return {kind:"soon",due};
  return null;
}
function statusAt(t,end){
  let s=null;
  for(const e of t.log||[]){
    if(new Date(e.t)>end) break;
    if(e.type==="created"||e.type==="moved"||e.type==="restored") s=e.to;
    else if(e.type==="removed") s="removed";
  }
  return s;
}

/* ---------- task + project writes ---------- */
function moveTask(id,status,order){
  const t=tasks.get(id);if(!t) return;
  if(t.status!==status){
    const now=nowIso();
    t.log=[...t.log,{taskId:id,by:me.id,type:"moved",from:t.status,to:status,t:now}];
    t.status=status;t.completedAt=status==="done"?now:null;
  }
  if(order!=null) t.order=order;
  render();
  act({action:"task.move",id,status,order:order==null?undefined:order});
}
const snooze=(id,untilMs)=>act({action:"task.snooze",id,until:new Date(untilMs).toISOString()});
const addTask=(projectId,title,due)=>act({action:"task.create",projectId,title,due:due||null});

/* ---------- modal ---------- */
function modal(title,build,opts={}){
  const prev=document.activeElement;
  const back=h("div",{class:"modal-back",onmousedown:e=>{if(e.target===back&&!opts.locked)close();}});
  const box=h("div",{class:"modal",role:"dialog","aria-modal":"true","aria-label":title});
  modalOpen++;
  function close(){document.removeEventListener("keydown",onKey);back.remove();modalOpen--;if(prev&&prev.focus&&document.contains(prev))prev.focus();}
  function onKey(e){if(e.key==="Escape"&&!opts.locked)close();}
  box.append(h("h2",{text:title}),build(close));
  back.append(box);document.body.append(back);document.addEventListener("keydown",onKey);
  const first=box.querySelector("input,textarea,select,button");if(first)first.focus();
  return close;
}
const field=(label,id,control)=>h("div",{},h("label",{for:id,text:label}),control);
function sel(id,opts,val){const s=h("select",{id},opts.map(o=>h("option",{value:o[0],text:o[1]})));s.value=val;return s;}
const contents=(...k)=>h("div",{style:"display:contents"},...k);

function membersPicker(p,selected){
  const wrap=h("div",{class:"members"});
  const others=[...users.values()].filter(u=>u.active&&u.id!==(p?p.ownerId:me.id));
  if(!others.length) wrap.append(h("p",{class:"note",text:"No other people have accounts yet. The super admin can add them."}));
  others.forEach(u=>{
    const cb=h("input",{type:"checkbox",value:u.id,id:"mem-"+u.id});cb.checked=selected.includes(u.id);
    wrap.append(h("label",{for:"mem-"+u.id},cb,u.name,h("span",{class:"note",text:u.email})));
  });
  wrap.value=()=>[...wrap.querySelectorAll("input:checked")].map(i=>i.value);
  return wrap;
}

function projectDialog(p){
  let color=safeColor(p?.color||PALETTE[projects.size%PALETTE.length]);
  modal(p?"Edit project":"New project",close=>{
    const name=h("input",{id:"pj-name",type:"text",maxlength:"60",placeholder:"e.g. Website redesign"});name.value=p?.name||"";
    const sw=h("div",{class:"sw",role:"group","aria-label":"Project colour"});
    const paint=()=>sw.querySelectorAll("button").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.c===color)));
    PALETTE.forEach(c=>{const b=h("button",{type:"button","aria-label":"Colour "+c,dataset:{c},onclick:()=>{color=c;paint();}});b.style.setProperty("--pc",c);sw.append(b);});
    paint();
    const mem=membersPicker(p,p?p.members:[]);
    const err=h("div",{class:"err",role:"alert"});
    const arch=p?h("button",{type:"button",class:"btn",text:p.archived?"Unarchive":"Archive project",onclick:async()=>{
      await act({action:"project.update",id:p.id,archived:!p.archived});if(!p.archived)ui.project="all";close();}}):null;
    const save=async()=>{
      const n=name.value.trim();if(!n){name.focus();return;}
      try{
        let id=p?.id;
        if(p) await api("/api/act",{action:"project.update",id,name:n,color});
        else id=(await api("/api/act",{action:"project.create",name:n,color})).id;
        await api("/api/act",{action:"project.members",id,userIds:mem.value()});
        if(!p){ui.project=id;store("dtr.project",id);}
        close();await loadState(true);
      }catch(e){err.textContent=e.message;try{await loadState(true);}catch(_){}}
    };
    name.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();save();}});
    return contents(field("Name","pj-name",name),h("div",{},h("label",{text:"Colour"}),sw),
      h("div",{},h("label",{text:"Share with"}),mem,h("p",{class:"note",text:"People you share with can see this project, add and move tasks, and be assigned tasks."})),
      err,h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:p?"Save":"Create project",onclick:save}),
      h("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:close}),h("span",{class:"sp"}),arch));
  });
}

function taskDialog(id){
  const t=tasks.get(id);if(!t) return;
  modal("Edit task",close=>{
    const title=h("input",{id:"t-title",type:"text",maxlength:"200"});title.value=t.title||"";
    const notesEl=h("textarea",{id:"t-notes",maxlength:"4000",placeholder:"Details, links, blockers"});notesEl.value=t.notes||"";
    const popts=projectList(false).map(p=>[p.id,p.name]);
    if(!popts.some(o=>o[0]===t.projectId)) popts.push([t.projectId,projName(t.projectId)]);
    const proj=sel("t-proj",popts,t.projectId);
    const assignee=h("select",{id:"t-assignee"});
    const fillAssignees=(pid,keep)=>{
      assignee.replaceChildren(h("option",{value:"",text:"Unassigned"}),...peopleIn(pid).map(u=>h("option",{value:u.id,text:u.name})));
      assignee.value=peopleIn(pid).some(u=>u.id===keep)?keep:"";
    };
    fillAssignees(t.projectId,t.assigneeId);
    proj.addEventListener("change",()=>fillAssignees(proj.value,assignee.value));
    const prio=sel("t-prio",Object.entries(PRIO),t.priority||"normal");
    const status=sel("t-status",ORDER.map(s=>[s,STAT[s]]),t.status);
    const due=h("input",{id:"t-due",type:"datetime-local"});due.value=dueInput(t.due);
    const clearDue=h("button",{type:"button",class:"btn ghost",text:"Clear",onclick:()=>{due.value="";due.focus();}});
    const remind=sel("t-remind",REMIND_OPTS,t.remind===null||t.remind===undefined?(t.due?"none":"15"):String(t.remind));
    const err=h("div",{class:"err",role:"alert"});
    let armed=false;
    const rm=h("button",{type:"button",class:"btn danger",text:"Remove task",onclick:async()=>{
      if(!armed){armed=true;rm.textContent="Confirm remove";return;}
      close();await act({action:"task.remove",id});toast("Task removed. You can restore it from History.");
    }});
    const save=async()=>{
      const nt=title.value.trim();if(!nt){title.focus();return;}
      const patch={title:nt,notes:notesEl.value,priority:prio.value,projectId:proj.value,status:status.value,assigneeId:assignee.value||null};
      if(due.value!==dueInput(t.due)) patch.due=due.value?new Date(due.value).toISOString():null;
      const dueNow=due.value?true:false;
      if(dueNow) patch.remind=remind.value==="none"?null:Number(remind.value);
      try{await api("/api/act",{action:"task.update",id,patch});close();await loadState(true);}
      catch(e){err.textContent=e.message;try{await loadState(true);}catch(_){}}
    };
    title.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();save();}});
    return contents(field("Task","t-title",title),field("Notes","t-notes",notesEl),
      h("div",{class:"row2"},field("Project","t-proj",proj),field("Assigned to","t-assignee",assignee)),
      h("div",{class:"row2"},field("Status","t-status",status),field("Priority","t-prio",prio)),
      h("div",{class:"row2"},field("Due date and time","t-due",h("div",{class:"duefield"},due,clearDue)),field("Reminder","t-remind",remind)),
      h("p",{class:"note",text:`Added by ${userName(t.createdBy)}. Reminders go to the assignee, or to the creator when nobody is assigned.`}),
      err,h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:"Save",onclick:save}),
        h("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:close}),h("span",{class:"sp"}),rm));
  });
}

/* ---------- board ---------- */
function openTasksFor(pid){return [...tasks.values()].filter(t=>!t.deleted&&t.projectId===pid&&t.status!=="done").length;}
function boardTasks(){
  const live=new Set(projectList(false).map(p=>p.id));
  return [...tasks.values()].filter(t=>!t.deleted&&(ui.project==="all"?live.has(t.projectId):t.projectId===ui.project)&&(!ui.mineOnly||t.assigneeId===me.id));
}
function renderBoard(main){
  const plist=projectList(false);
  if(ui.project!=="all"&&!projects.has(ui.project)) ui.project="all";
  if(!projects.size){
    const inp=h("input",{id:"first-project",type:"text",maxlength:"60",placeholder:"Project name"});
    main.append(h("div",{class:"empty"},h("h2",{text:"Start with a project"}),
      h("p",{text:"Tasks live inside projects. Name your first one, then add tasks as cards and drag them across the board. You can share a project with other people later."}),
      h("form",{onsubmit:async e=>{e.preventDefault();const n=inp.value.trim();if(!n)return;const r=await act({action:"project.create",name:n,color:PALETTE[0]});if(r){ui.project=r.id;render();}}},
        inp,h("button",{class:"btn primary",type:"submit",text:"Create project"}))));
    return;
  }
  const archivedN=projectList(true).filter(p=>p.archived).length;
  const chips=h("div",{class:"chips",role:"group","aria-label":"Projects"});
  const pick=id=>{ui.project=id;store("dtr.project",id);render();};
  const chip=(id,label,color,n,dim,by)=>h("button",{type:"button",class:"chip"+(dim?" dim":""),"aria-pressed":String(ui.project===id),onclick:()=>pick(id)},
    color?pdot(color):null,label,by?h("span",{class:"by",text:"by "+by}):null,h("span",{class:"n",text:String(n)}));
  chips.append(chip("all","All projects",null,[...tasks.values()].filter(t=>!t.deleted&&t.status!=="done"&&projects.get(t.projectId)&&!projects.get(t.projectId).archived).length));
  const byLabel=p=>p.ownerId!==me.id?userName(p.ownerId):null;
  plist.forEach(p=>chips.append(chip(p.id,p.name,p.color,openTasksFor(p.id),false,byLabel(p))));
  if(ui.showArchived) projectList(true).filter(p=>p.archived).forEach(p=>chips.append(chip(p.id,p.name,p.color,openTasksFor(p.id),true,byLabel(p))));
  if(archivedN) chips.append(h("button",{type:"button",class:"btn ghost",text:(ui.showArchived?"Hide":"Show")+" archived ("+archivedN+")",onclick:()=>{ui.showArchived=!ui.showArchived;render();}}));
  chips.append(h("span",{class:"spacer"}));
  if(users.size>1) chips.append(h("button",{type:"button",class:"btn","aria-pressed":String(ui.mineOnly),text:ui.mineOnly?"Showing: assigned to me":"Only assigned to me",onclick:()=>{ui.mineOnly=!ui.mineOnly;render();}}));
  const cur=projects.get(ui.project);
  if(cur&&canManage(cur)) chips.append(h("button",{type:"button",class:"btn",text:cur.members.length?`Edit project, shared with ${cur.members.length}`:"Edit and share project",onclick:()=>projectDialog(cur)}));
  chips.append(h("button",{type:"button",class:"btn",text:"New project",onclick:()=>projectDialog(null)}));
  main.append(chips);

  const all=boardTasks();
  const by={todo:[],doing:[],done:[]};
  all.forEach(t=>{(by[t.status]||by.todo).push(t);});
  by.todo.sort((a,b)=>(a.order||0)-(b.order||0));
  by.doing.sort((a,b)=>(a.order||0)-(b.order||0));
  by.done.sort((a,b)=>String(b.completedAt||"").localeCompare(String(a.completedAt||"")));
  const cutoff=Date.now()-7*864e5;
  const doneShown=ui.doneAll?by.done:by.done.filter(t=>!t.completedAt||new Date(t.completedAt).getTime()>=cutoff);
  const hiddenDone=by.done.length-doneShown.length;

  const cols=h("div",{class:"cols"});
  ORDER.forEach(s=>{
    const list=s==="done"?doneShown:by[s];
    const head=h("div",{class:"col-h"},h("h2",{text:STAT[s]}),h("span",{class:"n",text:String(list.length)}));
    if(s==="done"&&(hiddenDone>0||ui.doneAll)) head.append(h("button",{type:"button",class:"more",text:ui.doneAll?"Show last 7 days":"Show "+hiddenDone+" older",onclick:()=>{ui.doneAll=!ui.doneAll;render();}}));
    const body=h("div",{class:"col-body",dataset:{status:s}},list.map(t=>card(t,s)));
    if(!list.length) body.append(h("div",{class:"hint",text:s==="todo"?"Add a task above.":"Drop a card here."}));
    wireDrop(body,s);
    const col=h("section",{class:"col",dataset:{status:s},"aria-label":STAT[s]},head);
    if(s==="todo") col.append(addForm(plist));
    col.append(body);cols.append(col);
  });
  main.append(cols);
  if(ui.refocusAdd){ui.refocusAdd=false;const i=$("#add-title");if(i)i.focus();}
}
function addForm(plist){
  const title=h("input",{id:"add-title",type:"text",maxlength:"200",placeholder:"Add a task","aria-label":"New task title"});
  let proj=null;
  if(ui.project==="all"){proj=sel("add-proj",plist.map(p=>[p.id,p.name]),ui.lastProj&&projects.has(ui.lastProj)?ui.lastProj:plist[0]?.id);proj.setAttribute("aria-label","Project for the new task");}
  const dueEl=h("input",{id:"add-due",type:"datetime-local",class:"dt","aria-label":"Due date and time (optional)",title:"Due date and time (optional)"});
  return h("form",{class:"add",onsubmit:e=>{
    e.preventDefault();const v=title.value.trim();if(!v)return;
    const pid=proj?proj.value:ui.project;if(!pid||!projects.has(pid)){toast("Pick a project first.");return;}
    const dv=dueEl.value?new Date(dueEl.value).toISOString():null;
    ui.lastProj=pid;ui.refocusAdd=true;title.value="";dueEl.value="";addTask(pid,v,dv);
  }},title,proj,dueEl,h("button",{class:"btn primary",type:"submit",text:"Add"}));
}
function card(t,s){
  const p=projects.get(t.projectId);
  const mv=h("span",{class:"mv"});
  const i=ORDER.indexOf(s);
  if(i>0) mv.append(h("button",{type:"button","aria-label":"Move to "+STAT[ORDER[i-1]],title:"Move to "+STAT[ORDER[i-1]],text:"\u2190",onclick:e=>{e.stopPropagation();moveTask(t.id,ORDER[i-1],Date.now());}}));
  if(i<2) mv.append(h("button",{type:"button","aria-label":"Move to "+STAT[ORDER[i+1]],title:"Move to "+STAT[ORDER[i+1]],text:"\u2192",onclick:e=>{e.stopPropagation();moveTask(t.id,ORDER[i+1],Date.now());}}));
  const stamp=s==="done"&&t.completedAt?"Done "+fmtDayShort(keyOf(t.completedAt)):"Added "+fmtDayShort(keyOf(t.createdAt||nowIso()));
  const dc=dueClass(t,Date.now());
  const c=h("article",{class:"card",draggable:"true",tabindex:"0",dataset:{id:t.id},
    onclick:()=>taskDialog(t.id),
    onkeydown:e=>{if((e.key==="Enter"||e.key===" ")&&e.target===c){e.preventDefault();taskDialog(t.id);}},
    ondragstart:e=>{dragId=t.id;c.classList.add("dragging");e.dataTransfer.effectAllowed="move";try{e.dataTransfer.setData("text/plain",t.id);}catch(_){}},
    ondragend:()=>{dragId=null;c.classList.remove("dragging");clearMarks();}},
    ui.project==="all"&&p?h("div",{class:"card-p"},pdot(p.color),p.name):null,
    h("div",{class:"card-t",text:t.title}),
    t.notes?h("div",{class:"card-n",text:t.notes}):null,
    t.due&&s!=="done"?h("div",{},h("span",{class:"card-due "+dc,text:(dc==="overdue"?"Overdue ":"Due ")+fmtDue(t.due)})):null,
    h("div",{class:"card-f"},t.priority==="high"?h("span",{class:"tag high",text:"High"}):null,
      t.assigneeId?h("span",{class:"who",title:"Assigned to "+userName(t.assigneeId)},h("span",{class:"av",text:initials(userName(t.assigneeId))}),t.assigneeId===me.id?"You":userName(t.assigneeId).split(" ")[0]):null,
      h("span",{text:stamp}),mv));
  return c;
}
function cardsIn(body){return [...body.querySelectorAll(".card:not(.dragging)")];}
function dropIndex(body,y){const cs=cardsIn(body);for(let i=0;i<cs.length;i++){const r=cs[i].getBoundingClientRect();if(y<r.top+r.height/2)return i;}return cs.length;}
function clearMarks(){document.querySelectorAll(".drop-before").forEach(n=>n.classList.remove("drop-before"));document.querySelectorAll(".drop-end").forEach(n=>n.classList.remove("drop-end"));}
function wireDrop(body,status){
  body.addEventListener("dragover",e=>{
    if(!dragId) return;e.preventDefault();e.dataTransfer.dropEffect="move";clearMarks();
    const cs=cardsIn(body),i=dropIndex(body,e.clientY);
    if(i<cs.length) cs[i].classList.add("drop-before");else body.classList.add("drop-end");
  });
  body.addEventListener("dragleave",e=>{if(!body.contains(e.relatedTarget))clearMarks();});
  body.addEventListener("drop",e=>{
    e.preventDefault();const id=dragId;if(!id)return;
    const cs=cardsIn(body),i=dropIndex(body,e.clientY);clearMarks();
    const prev=cs[i-1]&&tasks.get(cs[i-1].dataset.id),next=cs[i]&&tasks.get(cs[i].dataset.id);
    let order;
    if(prev&&next) order=((prev.order||0)+(next.order||0))/2;
    else if(prev) order=(prev.order||0)+1000;
    else if(next) order=(next.order||0)-1000;
    else order=Date.now();
    dragId=null;moveTask(id,status,order);
  });
}

/* ---------- daily report ---------- */
function dayData(day,uid){
  const end=endOfDay(day),done=[],started=[],added=[],doing=[];
  for(const t of tasks.values()){
    let dn=null,st=null,ad=null;
    for(const e of t.log||[]){
      if(e.by!==uid||keyOf(e.t)!==day) continue;
      if(e.type==="created") ad=e;
      if(e.type==="moved"&&e.to==="done") dn=e;
      if(e.type==="moved"&&e.to==="doing") st=e;
    }
    const base={id:t.id,title:t.title,projectId:t.projectId};
    if(dn) done.push({...base,t:dn.t});
    if(st&&!dn) started.push({...base,t:st.t});
    if(ad) added.push({...base,t:ad.t});
    const mine=t.assigneeId===uid||(!t.assigneeId&&t.createdBy===uid);
    if(mine&&statusAt(t,end)==="doing") doing.push(base);
  }
  return {done,started,added,doing};
}
function groupByProject(items){
  const order=new Map(projectList(true).map((p,i)=>[p.id,i]));
  const g=new Map();
  items.forEach(i=>{if(!g.has(i.projectId))g.set(i.projectId,[]);g.get(i.projectId).push(i);});
  return [...g].sort((a,b)=>(order.get(a[0])??99)-(order.get(b[0])??99)).map(([pid,list])=>({pid,list:list.sort((a,b)=>String(a.t||"").localeCompare(String(b.t||""))||a.title.localeCompare(b.title))}));
}
function doneCounts(uid){
  const m=new Map();
  for(const t of tasks.values()){const seen=new Set();for(const e of t.log||[])if(e.by===uid&&e.type==="moved"&&e.to==="done")seen.add(keyOf(e.t));seen.forEach(k=>m.set(k,(m.get(k)||0)+1));}
  return m;
}
function reportText(day,uid){
  const d=dayData(day,uid),L=[`Daily report: ${userName(uid)}, ${fmtDay(day)}`,""];
  const sec=(name,items)=>{
    if(!items.length) return;
    L.push(`${name} (${items.length})`);
    groupByProject(items).forEach(g=>{L.push(projName(g.pid));g.list.forEach(i=>L.push(`- ${i.title}`));});
    L.push("");
  };
  sec("Completed",d.done);sec("In progress at end of day",d.doing);sec("Started",d.started);sec("Added",d.added);
  if(L.length===2) L.push("No task activity recorded.","");
  const n=notes.get(uid+"|"+day);if(n&&n.text.trim()){L.push("Notes",n.text.trim(),"");}
  return L.join("\n").trimEnd()+"\n";
}
function section(cls,title,items,emptyText,withTime){
  const s=h("section",{class:"sec "+cls},h("h2",{},title,h("span",{class:"n",text:String(items.length)})));
  if(!items.length){s.append(h("p",{class:"none",text:emptyText}));return s;}
  groupByProject(items).forEach(g=>{
    s.append(h("h4",{},pdot(projColor(g.pid)),projName(g.pid)),
      h("ul",{},g.list.map(i=>h("li",{},h("span",{class:"t",text:i.title}),withTime&&i.t?h("span",{class:"tm",text:fmtTime(i.t)}):null))));
  });
  return s;
}
async function copyText(text){
  try{await navigator.clipboard.writeText(text);toast("Copied");}
  catch(_){
    modal("Copy text",close=>{const ta=h("textarea",{class:"copybox","aria-label":"Text to copy",readonly:"true"});ta.value=text;setTimeout(()=>{ta.focus();ta.select();},0);
      return contents(h("p",{class:"note",text:"Your browser blocked automatic copying. Select the text below and copy it."}),ta,h("div",{class:"foot"},h("button",{type:"button",class:"btn",text:"Close",onclick:close})));});
  }
}
function saveFile(filename,data,mime){
  const url=URL.createObjectURL(new Blob([data],{type:mime||"text/plain"}));
  const a=h("a",{href:url,download:filename});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function setNoteState(t){const n=$("#note-state");if(n)n.textContent=t;}
function saveNote(day,text){
  clearTimeout(noteTimer);setNoteState("Saving…");
  noteTimer=setTimeout(async()=>{
    try{
      await api("/api/act",{action:"note.save",day,text});
      if(text.trim()) notes.set(me.id+"|"+day,{userId:me.id,day,text});else notes.delete(me.id+"|"+day);
      setNoteState("Saved");
    }catch(e){setNoteState("Not saved. "+e.message);}
  },700);
}
function renderReport(main){
  const day=ui.date,today=todayKey(),uid=ui.repUser||me.id,d=dayData(day,uid),counts=doneCounts(uid);
  const mineRep=uid===me.id;
  const dateIn=h("input",{id:"rep-date",type:"date","aria-label":"Report date",onchange:e=>{if(e.target.value){ui.date=e.target.value;render();}}});dateIn.value=day;
  const nav=h("div",{class:"rep-nav"});
  if(isAdmin()){
    const ps=sel("rep-user",[...users.values()].filter(u=>u.active||u.id===uid).map(u=>[u.id,u.name+(u.id===me.id?" (you)":"")]),uid);
    ps.setAttribute("aria-label","Report for");ps.onchange=()=>{ui.repUser=ps.value;render();};
    nav.append(h("div",{class:"rep-who"},"Report for",ps));
  }
  nav.append(h("button",{type:"button",class:"btn","aria-label":"Previous day",text:"\u2190",onclick:()=>{ui.date=addDays(day,-1);render();}}),dateIn,
    h("button",{type:"button",class:"btn","aria-label":"Next day",text:"\u2192",onclick:()=>{ui.date=addDays(day,1);render();}}),
    h("button",{type:"button",class:"btn",text:"Today",onclick:()=>{ui.date=todayKey();render();}}));
  main.append(h("div",{class:"rep-head"},h("h1",{text:fmtDay(day)}),day===today?h("span",{class:"tag today",text:"Today"}):null,mineRep?null:h("span",{class:"tag",text:userName(uid)}),nav));
  const strip=h("div",{class:"strip",role:"group","aria-label":"Last 14 days, bars show tasks completed"});
  let max=1;const days=[];for(let i=13;i>=0;i--){const k=addDays(today,-i);days.push(k);max=Math.max(max,counts.get(k)||0);}
  days.forEach(k=>{const n=counts.get(k)||0,dt=parseKey(k);
    const bar=h("i",{class:n?"":"z"});bar.style.height=Math.max(2,Math.round(22*n/max))+"px";
    strip.append(h("button",{type:"button","aria-pressed":String(k===day),"aria-label":`${fmtDayShort(k)}, ${n} completed`,onclick:()=>{ui.date=k;render();}},
      h("span",{text:dt.toLocaleDateString(undefined,{weekday:"short"})}),h("b",{text:String(dt.getDate())}),h("span",{class:"bar"},bar),h("span",{text:String(n)})));});
  main.append(strip);
  const left=h("div",{},
    section("done","Completed",d.done,"Nothing completed on this day.",true),
    section("doing","In progress at end of day",d.doing,"Nothing in progress.",false),
    section("added","Added",d.added,"No tasks added.",true));
  if(d.started.length) left.append(section("added","Started",d.started,"",true));
  const ta=h("textarea",{id:"day-notes",placeholder:mineRep?"Blockers, context, plan for tomorrow":"No notes",maxlength:"6000","aria-label":"Notes for this day",
    oninput:mineRep?e=>saveNote(day,e.target.value):null,readonly:mineRep?null:"true"});
  ta.value=notes.get(uid+"|"+day)?.text||"";
  const acts=h("div",{class:"acts"},h("button",{type:"button",class:"btn primary",text:"Copy report",onclick:()=>copyText(reportText(day,uid))}),
    h("button",{type:"button",class:"btn",text:"Download .md",onclick:()=>saveFile(`daily-report-${day}.md`,reportText(day,uid),"text/markdown")}));
  main.append(h("div",{class:"rep"},left,h("aside",{class:"side"},h("h2",{text:mineRep?"Notes for the day":userName(uid)+"\u2019s notes"}),ta,h("div",{class:"state",id:"note-state"}),acts)));
}

/* ---------- history ---------- */
function allEvents(){
  const out=[];
  for(const t of tasks.values())(t.log||[]).forEach((e,i)=>out.push({id:t.id,t,e,i,last:i===t.log.length-1}));
  out.sort((a,b)=>b.e.t.localeCompare(a.e.t)||b.i-a.i);return out;
}
function describeParts(x){
  const e=x.e,S=s=>STAT[s]||s,B=txt=>({b:txt});
  switch(e.type){
    case "created":return ["Added to ",B(S(e.to||"todo"))];
    case "moved":return [B(S(e.from))," \u2192 ",B(S(e.to))];
    case "edited":return [e.note||"Edited"];
    case "project":return ["Moved from ",B(projName(e.from))," to ",B(projName(e.to))];
    case "removed":return ["Removed from ",B(S(e.from))];
    case "restored":return ["Restored to ",B(S(e.to))];
    case "assigned":return e.to?["Assigned to ",B(userName(e.to))]:["Unassigned from ",B(e.from?userName(e.from):"nobody")];
    case "due":return e.to?["Due ",B(fmtDue(e.to))]:["Due date cleared"];
    default:return [e.type];
  }
}
const describe=x=>describeParts(x).map(p=>typeof p==="string"?p:h("b",{text:p.b}));
const describeText=x=>describeParts(x).map(p=>typeof p==="string"?p:p.b).join("");
function filteredEvents(){
  const q=ui.hist.q.trim().toLowerCase();
  return allEvents().filter(x=>
    (ui.hist.project==="all"||x.t.projectId===ui.hist.project)&&
    (ui.hist.person==="all"||x.e.by===ui.hist.person)&&
    (ui.hist.kind==="all"||(ui.hist.kind==="done"&&x.e.type==="moved"&&x.e.to==="done"))&&
    (!q||(x.t.title||"").toLowerCase().includes(q)||(x.e.note||"").toLowerCase().includes(q)));
}
function renderHistoryList(box){
  const evs=filteredEvents(),shown=evs.slice(0,ui.hist.limit);
  box.replaceChildren();
  if(!shown.length){box.append(h("div",{class:"hint",text:tasks.size?"No activity matches these filters.":"Activity appears here as you add and move tasks."}));return;}
  let day=null;
  shown.forEach(x=>{
    const k=keyOf(x.e.t);
    if(k!==day){day=k;box.append(h("div",{class:"hday"},k===todayKey()?"Today":fmtDay(k)));}
    const act1=x.t.deleted&&x.last&&x.e.type==="removed"?h("button",{type:"button",class:"btn",text:"Restore",onclick:async()=>{await act({action:"task.restore",id:x.id});toast("Task restored");}}):h("span");
    box.append(h("div",{class:"ev"},h("span",{class:"tm",text:fmtTime(x.e.t)}),
      h("div",{class:"what"},h("span",{class:"ti"+(x.t.deleted?" gone":""),text:x.t.title}),
        h("span",{class:"pn"},pdot(projColor(x.t.projectId)),projName(x.t.projectId)),
        h("span",{class:"de"},describe(x)),
        h("span",{class:"pn",text:"by "+(x.e.by===me.id?"you":userName(x.e.by))})),act1));
  });
  if(evs.length>shown.length) box.append(h("div",{style:"padding:14px 0;text-align:center"},h("button",{type:"button",class:"btn",text:`Show more (${evs.length-shown.length} older)`,onclick:()=>{ui.hist.limit+=150;renderHistoryList(box);}})));
}
const csvCell=v=>{let s=String(v==null?"":v);if(/^[=+\-@\t\r]/.test(s))s="'"+s;return /[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
function historyCsv(){
  const rows=[["Date","Time","Project","Task","By","Event","Detail","Current status"]];
  allEvents().reverse().forEach(x=>rows.push([keyOf(x.e.t),fmtTime(x.e.t),projName(x.t.projectId),x.t.title,userName(x.e.by),x.e.type,describeText(x),x.t.deleted?"Removed":STAT[x.t.status]]));
  return rows.map(r=>r.map(csvCell).join(",")).join("\n")+"\n";
}
function renderHistory(main){
  const box=h("div",{id:"hist-list"});
  const refresh=()=>{ui.hist.limit=150;renderHistoryList(box);};
  const q=h("input",{id:"hist-q",type:"text",placeholder:"Search tasks","aria-label":"Search history",oninput:e=>{ui.hist.q=e.target.value;refresh();}});q.value=ui.hist.q;
  const proj=sel("hist-proj",[["all","All projects"],...projectList(true).map(p=>[p.id,p.name+(p.archived?" (archived)":"")])],projects.has(ui.hist.project)?ui.hist.project:"all");
  proj.setAttribute("aria-label","Filter by project");proj.onchange=()=>{ui.hist.project=proj.value;refresh();};
  const f=h("div",{class:"hf"},q,proj);
  if(users.size>1){
    const person=sel("hist-person",[["all","Everyone"],...[...users.values()].map(u=>[u.id,u.id===me.id?"Me":u.name])],users.has(ui.hist.person)?ui.hist.person:"all");
    person.setAttribute("aria-label","Filter by person");person.onchange=()=>{ui.hist.person=person.value;refresh();};f.append(person);
  }
  const kind=sel("hist-kind",[["all","All activity"],["done","Completed only"]],ui.hist.kind);
  kind.setAttribute("aria-label","Filter by activity");kind.onchange=()=>{ui.hist.kind=kind.value;refresh();};
  f.append(kind,h("span",{class:"sp"}),h("button",{type:"button",class:"btn",text:"Download CSV",onclick:()=>saveFile("task-history.csv",historyCsv(),"text/csv")}));
  main.append(f,box);renderHistoryList(box);
}

/* ---------- users (super admin) ---------- */
function genPassword(){
  const chars="abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789",a=new Uint32Array(14);crypto.getRandomValues(a);
  return [...a].map(n=>chars[n%chars.length]).join("");
}
function showCredentials(name,email,password){
  const text=`Sign in: ${location.origin}\nEmail: ${email}\nTemporary password: ${password}\n\nYou will be asked to choose your own password the first time you sign in.`;
  modal(`Account ready for ${name}`,close=>contents(
    h("p",{class:"note",text:"Share these details with them privately. The password is not shown again."}),
    h("div",{class:"cred",text}),
    h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:"Copy details",onclick:()=>copyText(text)}),h("button",{type:"button",class:"btn ghost",text:"Done",onclick:close}))));
}
async function admin(body){
  try{const r=await api("/api/admin",body);await loadState(true);return r;}catch(e){toast(e.message);return null;}
}
function renderUsers(main){
  const name=h("input",{id:"nu-name",type:"text",maxlength:"80",autocomplete:"off"});
  const email=h("input",{id:"nu-email",type:"text",inputmode:"email",autocomplete:"off"});
  const pw=h("input",{id:"nu-pw",type:"text",autocomplete:"off"});pw.value=genPassword();
  const err=h("div",{class:"err",role:"alert"});
  const create=async e=>{
    e.preventDefault();err.textContent="";
    const body={action:"createUser",name:name.value,email:email.value,password:pw.value};
    try{await api("/api/admin",body);}catch(x){err.textContent=x.message;return;}
    showCredentials(name.value.trim(),email.value.trim().toLowerCase(),pw.value);
    name.value="";email.value="";pw.value=genPassword();await loadState(true);
  };
  main.append(h("div",{class:"page-h"},h("h1",{text:"Users"}),h("span",{class:"note",text:"Only you can create accounts. There is no public sign-up."})),
    h("form",{class:"cform",onsubmit:create},field("Name","nu-name",name),field("Email","nu-email",email),field("Temporary password","nu-pw",pw),
      h("button",{type:"button",class:"btn",text:"Generate",onclick:()=>{pw.value=genPassword();}}),h("button",{type:"submit",class:"btn primary",text:"Create user"})),err);
  const rows=[...users.values()].sort((a,b)=>(a.role===b.role?a.name.localeCompare(b.name):a.role==="admin"?-1:1)).map(u=>{
    const acts=h("div",{class:"acts"});
    acts.append(h("button",{type:"button",class:"btn sm",text:"Rename",onclick:()=>renameDialog(u)}),
      h("button",{type:"button",class:"btn sm",text:"Reset password",onclick:()=>resetDialog(u)}));
    if(u.role!=="admin") acts.append(h("button",{type:"button",class:"btn sm"+(u.active?" danger":""),text:u.active?"Disable":"Enable",onclick:()=>admin({action:"setActive",id:u.id,active:!u.active})}));
    return h("tr",{},h("td",{text:u.name}),h("td",{text:u.email}),
      h("td",{},h("span",{class:"tag"+(u.role==="admin"?" today":""),text:u.role==="admin"?"Super admin":"Member"})," ",
        u.active?(u.mustChange?h("span",{class:"tag",text:"Must set password"}):null):h("span",{class:"tag high",text:"Disabled"})),h("td",{},acts));
  });
  main.append(h("div",{class:"tblwrap"},h("table",{class:"tbl"},h("thead",{},h("tr",{},["Name","Email","Status","Actions"].map(x=>h("th",{text:x})))),h("tbody",{},rows))));
}
function renameDialog(u){
  modal("Rename user",close=>{
    const n=h("input",{id:"rn-name",type:"text",maxlength:"80"});n.value=u.name;
    const go=async()=>{if(await admin({action:"rename",id:u.id,name:n.value}))close();};
    n.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();go();}});
    return contents(field("Name","rn-name",n),h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:"Save",onclick:go}),h("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:close})));
  });
}
function resetDialog(u){
  modal("Reset password for "+u.name,close=>{
    const pw=h("input",{id:"rp-pw",type:"text",autocomplete:"off"});pw.value=genPassword();
    const go=async()=>{if(await admin({action:"resetPassword",id:u.id,password:pw.value})){close();if(u.id!==me.id)showCredentials(u.name,u.email,pw.value);else toast("Password changed. Sign in again on other devices.");}};
    return contents(h("p",{class:"note",text:u.id===me.id?"This changes your own password.":"They will be signed out everywhere and must choose a new password at their next sign-in."}),
      field("New temporary password","rp-pw",pw),
      h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:"Reset password",onclick:go}),h("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:close})));
  });
}

/* ---------- account ---------- */
function passwordDialog(locked){
  modal(locked?"Choose your own password":"Change password",close=>{
    const cur=h("input",{id:"pw-cur",type:"password",autocomplete:"current-password"});
    const n1=h("input",{id:"pw-new",type:"password",autocomplete:"new-password"});
    const n2=h("input",{id:"pw-new2",type:"password",autocomplete:"new-password"});
    const err=h("div",{class:"err",role:"alert"});
    const go=async()=>{
      err.textContent="";
      if(n1.value!==n2.value){err.textContent="The new passwords do not match.";return;}
      try{const r=await api("/api/auth",{action:"password",current:cur.value,next:n1.value});me=r.me;close();toast("Password changed");await loadState(true);}
      catch(e){err.textContent=e.message;}
    };
    return contents(locked?h("p",{class:"note",text:"You signed in with a temporary password. Choose a new one to continue (at least 10 characters)."}):null,
      field(locked?"Temporary password":"Current password","pw-cur",cur),field("New password (10+ characters)","pw-new",n1),field("Repeat new password","pw-new2",n2),err,
      h("div",{class:"foot"},h("button",{type:"button",class:"btn primary",text:"Change password",onclick:go}),locked?null:h("button",{type:"button",class:"btn ghost",text:"Cancel",onclick:close}),
        locked?h("span",{class:"sp"}):null,locked?h("button",{type:"button",class:"btn ghost",text:"Sign out",onclick:logout}):null));
  },{locked});
}
async function logout(){try{await api("/api/auth",{action:"logout"});}catch(_){}location.reload();}
function showLogin(){
  $("#top").hidden=true;$("#alerts").replaceChildren();document.querySelectorAll(".modal-back").forEach(n=>n.remove());modalOpen=0;
  const email=h("input",{id:"li-email",type:"text",inputmode:"email",autocomplete:"username"});
  const pw=h("input",{id:"li-pw",type:"password",autocomplete:"current-password"});
  const err=h("div",{class:"err",role:"alert"});
  const btn=h("button",{class:"btn primary",type:"submit",text:"Sign in"});
  $("#main").replaceChildren(h("form",{class:"login",onsubmit:async e=>{
    e.preventDefault();err.textContent="";btn.disabled=true;
    try{await api("/api/auth",{action:"login",email:email.value,password:pw.value});await boot();}
    catch(x){err.textContent=x.message;btn.disabled=false;pw.value="";pw.focus();}
  }},h("h1",{text:"Daily task report"}),h("p",{text:"Sign in with the account your admin created for you."}),
    field("Email","li-email",email),field("Password","li-pw",pw),err,btn));
  document.title="Sign in | Daily task report";
  email.focus();
}

/* ---------- reminders ---------- */
function renderAlerts(){
  const box=$("#alerts"),now=Date.now();
  const list=[...tasks.values()].map(t=>({t,a:alertOf(t,now)})).filter(x=>x.a).sort((a,b)=>a.a.due-b.a.due);
  box.replaceChildren();
  document.title=(list.length?`(${list.length}) `:"")+"Daily task report";
  list.forEach(({t,a})=>{
    const key=t.id+":"+a.kind+":"+t.due;
    if(!seenAlerts.has(key)){seenAlerts.add(key);if(alertsInit)toast((a.kind==="overdue"?"Overdue: ":"Reminder: ")+t.title);}
  });
  alertsInit=true;
  if(!list.length) return;
  const wrap=h("section",{class:"alerts",role:"region","aria-label":"Reminders"},h("h2",{text:`Reminders (${list.length})`}));
  list.forEach(({t,a})=>{
    const acts=h("div",{class:"al-a"},h("button",{type:"button",class:"btn primary",text:"Mark done",onclick:()=>moveTask(t.id,"done",Date.now())}),
      h("button",{type:"button",class:"btn",text:"Snooze 1 hour",onclick:()=>snooze(t.id,Date.now()+36e5)}));
    if(a.kind==="overdue"){const tm=new Date();tm.setDate(tm.getDate()+1);tm.setHours(9,0,0,0);acts.append(h("button",{type:"button",class:"btn",text:"Tomorrow 09:00",onclick:()=>snooze(t.id,tm.getTime())}));}
    else acts.append(h("button",{type:"button",class:"btn",text:"Dismiss until due",onclick:()=>snooze(t.id,a.due)}));
    wrap.append(h("div",{class:"al "+a.kind},h("div",{class:"al-t"},
      h("button",{type:"button",class:"link",text:t.title,onclick:()=>taskDialog(t.id)}),
      h("span",{class:"al-d",text:(a.kind==="overdue"?"Overdue, was due ":"Due ")+fmtDue(t.due)}),
      h("span",{class:"al-p"},pdot(projColor(t.projectId)),projName(t.projectId))),acts));
  });
  box.append(wrap);
}
function dueSig(){
  const now=Date.now();
  return [...tasks.values()].filter(t=>t.due&&!t.deleted&&t.status!=="done").map(t=>t.id+":"+dueClass(t,now)+":"+(alertOf(t,now)?.kind||"")).join("|");
}

/* ---------- shell ---------- */
function readView(){let v=location.hash.slice(1);if(!VIEWS.includes(v)||(v==="users"&&!isAdmin()))v="board";ui.view=v;}
function renderStat(){
  const today=todayKey(),now=Date.now();let done=0,doing=0,od=0;
  for(const t of tasks.values()){
    if(t.deleted) continue;
    if(t.status==="doing"&&mineTask(t)) doing++;
    if(mineTask(t)&&dueClass(t,now)==="overdue") od++;
    for(const e of t.log||[])if(e.by===me.id&&e.type==="moved"&&e.to==="done"&&keyOf(e.t)===today){done++;break;}
  }
  $("#stat").replaceChildren(...[od?h("span",{class:"od"},"Overdue ",h("b",{text:String(od)})):null,h("span",{},"Done today ",h("b",{text:String(done)})),h("span",{},"In progress ",h("b",{text:String(doing)}))].filter(Boolean));
}
function renderMe(){
  $("#me").replaceChildren(...[h("span",{class:"who-n",text:me.name}),isAdmin()?h("span",{class:"tag today",text:"Super admin"}):null,
    h("button",{type:"button",class:"btn sm",text:"Change password",onclick:()=>passwordDialog(false)}),h("button",{type:"button",class:"btn sm",text:"Sign out",onclick:logout})].filter(Boolean));
}
function render(){
  if(!ready||!me) return;
  readView();
  $("#top").hidden=false;$("#nav-users").hidden=!isAdmin();
  VIEWS.forEach(v=>{const a=$("#nav-"+v);if(v===ui.view)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");});
  const main=$("#main"),ae=document.activeElement;
  const keep=ae&&main.contains(ae)&&ae.id&&(ae.tagName==="INPUT"||ae.tagName==="TEXTAREA")?{id:ae.id,v:ae.value,s:ae.selectionStart,e:ae.selectionEnd}:null;
  const scrollX=main.querySelector(".strip")?.scrollLeft||0;
  main.replaceChildren();
  if(ui.view==="board") renderBoard(main);else if(ui.view==="report") renderReport(main);else if(ui.view==="history") renderHistory(main);else renderUsers(main);
  if(keep){const n=document.getElementById(keep.id);if(n&&n.tagName!=="SELECT"&&!n.readOnly){if(n.value!==keep.v)n.value=keep.v;n.focus();try{n.setSelectionRange(keep.s,keep.e);}catch(_){}}}
  const st=main.querySelector(".strip");if(st){st.scrollLeft=scrollX||st.scrollWidth;}
  renderStat();renderMe();renderAlerts();lastSig=dueSig();
  if(me.mustChange&&!document.querySelector(".modal-back")) passwordDialog(true);
}

/* ---------- start ---------- */
async function boot(){
  try{
    await loadState(true);
    if(!me) return;
  }catch(e){$("#main").replaceChildren(h("div",{class:"msg",text:e.message+" Reload to try again."}));}
}
addEventListener("hashchange",()=>{if(ready&&!modalOpen)render();});
document.addEventListener("dragend",()=>{dragId=null;clearMarks();});
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&ready)loadState().catch(()=>{});});
setInterval(()=>{
  if(!ready||document.hidden) return;
  if(!dragId&&!modalOpen&&document.activeElement?.tagName!=="TEXTAREA") loadState().catch(()=>{});
  if(dueSig()!==lastSig) render();
},20000);
boot();
