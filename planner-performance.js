/* IPCVT | Painel semanal. Somente leitura, dados reais e auditoria existente. */
import {dateISO,days,addDay,labelDate,pct} from './planner-reports-data.js?v=20261116-aging-v1'
const F={period:'week',plan:'',team:'',owner:''}
const C={green:'#438561',blue:'#3979b7',red:'#c05252',amber:'#b68b42',purple:'#8b77b4',gray:'#89949b',teal:'#578f95'}
const E=(tag,cls='',text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e}
const btn=(label,fn,cls='pf-button')=>{const b=E('button',cls,label);b.type='button';b.onclick=fn;return b}
const fmt=n=>n===null||n===undefined?'—':Number(n).toLocaleString('pt-BR',{maximumFractionDigits:1})
const short=d=>d?d.slice(8,10)+'/'+d.slice(5,7):'—'
const monday=d=>addDay(d,-((new Date(d+'T12:00:00Z').getUTCDay()+6)%7))
const personKey=p=>String(p?.email||p?.name||p||'').trim().toLowerCase()
const personName=p=>p?.name||p?.email||String(p||'')
const people=t=>(t.assignees||[]).map(personName).filter(Boolean).join(', ')||'Sem responsável'
const valid=t=>t?.id&&!t.deleted&&t.title&&!/^(rotation_v1_|plan_cycle_v1_|plan_family_stop_v1_)/.test(t.id)
const uniq=arr=>[...new Map(arr.map(t=>[t.id,t])).values()]
const inRange=(d,a,b)=>!!d&&d>=a&&d<=b
const status=t=>({todo:'A fazer',doing:'Em andamento',done:'Concluída'})[t.status]||'A fazer'
const mean=arr=>arr.length?arr.reduce((s,v)=>s+v,0)/arr.length:null
const dateOf=a=>dateISO(a?.timestamp)
const timeOf=a=>a.timestamp?.toMillis?.()??(a.timestamp?.seconds!==undefined?a.timestamp.seconds*1000+(a.timestamp.nanoseconds||0)/1e6:Date.parse(a.timestamp)||0)
const metric=(name,items,color,value=items.length)=>({name,items,color,value})
const sortRows=rows=>rows.sort((a,b)=>(b.sort??0)-(a.sort??0)||a.name.localeCompare(b.name,'pt-BR'))
export function performanceModel({tasks=[],plans=[],events=[],activities=[],activityState,today,resolveDependencies,recurrence,cycleConfigOf,taskFamilyOf,filters=F}){
 const all=tasks.filter(valid),byId=new Map(all.map(t=>[t.id,t])),planNames=new Map(plans.map(p=>[p.id,p.name]))
 const ownerNames=new Map()
 for(const t of all)for(const p of t.assignees||[])if(personKey(p))ownerNames.set(personKey(p),personName(p))
 const selected=all.filter(t=>(!filters.plan||t.planId===filters.plan)&&(!filters.team||(t.team||'Sem equipe')===filters.team)&&(!filters.owner||(filters.owner==='__none'?!t.assignees?.length:t.assignees?.some(p=>personKey(p)===filters.owner))))
 const startWeek=monday(today),n=Number(filters.period)||1
 const end=filters.period==='last'?addDay(startWeek,-1):addDay(startWeek,6)
 const start=filters.period==='last'?addDay(startWeek,-7):addDay(startWeek,-7*(n-1))
 const cohort=selected.filter(t=>inRange(t.dueDate,start,end))
 const active=selected.filter(t=>t.status!=='done'&&(!t.dueDate||t.dueDate<=end))
 const late=active.filter(t=>t.dueDate&&t.dueDate<today)
 const inherited=late.filter(t=>t.dueDate<start)
 const auditReady=activityState==='loaded'
 const audit=auditReady?activities.filter(a=>a.entityType==='tasks'&&dateOf(a)).slice().sort((a,b)=>timeOf(b)-timeOf(a)):[]
 const latest=new Map(), completion=new Map()
 for(const a of audit)if(['completed','reopened'].includes(a.action)&&!latest.has(a.entityId))latest.set(a.entityId,a)
 for(const t of all){const a=latest.get(t.id);if(t.status==='done'&&a?.action==='completed'&&a.dueDate&&dateOf(a))completion.set(t.id,a)}
 const evidence=t=>completion.get(t.id)
 const punctual=t=>{const a=evidence(t);return !!a&&dateOf(a)<=a.dueDate}
 const verified=cohort.filter(evidence),onTime=verified.filter(punctual)
 const currentDone=cohort.filter(t=>t.status==='done')
 const links=resolveDependencies(all,all),pred=new Map(),successors=new Map(),missing=new Set()
 for(const l of [...links.links,...links.outOfView]){if(!pred.has(l.to))pred.set(l.to,new Set());pred.get(l.to).add(l.from);if(!successors.has(l.from))successors.set(l.from,new Set());successors.get(l.from).add(l.to)}
 for(const l of links.missing)missing.add(l.to)
 const blocked=t=>t.status!=='done'&&(missing.has(t.id)||[...(pred.get(t.id)||[])].some(id=>byId.get(id)?.status!=='done'))
 const blockedRows=active.filter(blocked)
 const near=t=>t.dueDate&&days(today,t.dueDate)>=0&&days(today,t.dueDate)<=7
 const stale=t=>{const d=days(dateISO(t.updatedAt),today);return d!==null&&d>=7}
 const risks=active.filter(t=>near(t)&&!blocked(t)&&(t.status==='todo'||!t.assignees?.length||stale(t)||['high','urgent'].includes(t.priority)))
 const changes=audit.filter(a=>inRange(dateOf(a),start,end)&&selected.some(t=>t.id===a.entityId))
 const rescheduled=selected.filter(t=>changes.some(a=>a.entityId===t.id&&a.changes?.some(c=>c.field==='dueDate')&&a.action!=='created'))
 const weeks=Array.from({length:Math.max(4,n)},(_,i)=>addDay(monday(end),-7*(Math.max(4,n)-1-i)))
 const weekRows=weeks.map(w=>{const ts=selected.filter(t=>inRange(t.dueDate,w,addDay(w,6))),done=ts.filter(t=>t.status==='done'),known=ts.filter(evidence),ok=known.filter(punctual),over=ts.filter(t=>t.status!=='done'&&t.dueDate<today);return {name:short(w),items:ts,values:[ts.length,done.length,known.length?ok.length:null],sets:[ts,done,ok],rate:pct(ok.length,known.length),sample:known.length,over,sort:0}})
 const ownMap=new Map(),teamMap=new Map()
 for(const t of uniq([...cohort,...active])){
  const keys=[...new Set((t.assignees||[]).map(personKey).filter(Boolean))]
  if(!keys.length)keys.push('__none')
  for(const k of keys){if(!ownMap.has(k))ownMap.set(k,[]);ownMap.get(k).push(t)}
  const k=t.team||'Sem equipe';if(!teamMap.has(k))teamMap.set(k,[]);teamMap.get(k).push(t)
 }
 const ownRows=sortRows([...ownMap].map(([k,ts])=>{
  const dated=ts.filter(t=>inRange(t.dueDate,start,end)),known=dated.filter(evidence),ok=known.filter(punctual)
  const lateOwn=ts.filter(t=>late.includes(t)&&!blocked(t)),lateBlocked=ts.filter(t=>late.includes(t)&&blocked(t))
  const overdue=ts.filter(t=>late.includes(t)),delays=overdue.map(t=>days(t.dueDate,today)).filter(v=>v!==null)
  const completed=dated.filter(t=>t.status==='done'),open=ts.filter(t=>t.status!=='done'&&!late.includes(t))
  return {name:ownerNames.get(k)||'Sem responsável',key:k,items:ts,known,ok,rate:pct(ok.length,known.length),lateOwn,lateBlocked,overdue,delay:mean(delays),completed,open,sort:overdue.length}
 }))
 const impacted=[]
 for(const t of all.filter(t=>t.status!=='done')){
  const seen=new Set([t.id]),queue=[t.id],direct=new Set()
  while(queue.length){const id=queue.shift();for(const next of successors.get(id)||[]){if(seen.has(next)||byId.get(next)?.status==='done')continue;seen.add(next);queue.push(next);if(id===t.id)direct.add(next)}}
  const items=active.filter(x=>x.id!==t.id&&seen.has(x.id))
  if(items.length)impacted.push({name:t.title,task:t,items,value:items.length,direct:items.filter(x=>direct.has(x.id)).length,sort:items.length,color:t.dueDate&&t.dueDate<today?C.red:C.amber})
 }
 const familyMap=new Map()
 for(const t of selected){
  const r=recurrence?.(t),cycle=cycleConfigOf?.(t.planId)
  if(!r&&!cycle&&!t.sourceTaskId)continue
  const family=cycle?taskFamilyOf?.(t):r?.sourceId||t.sourceTaskId||t.id
  if(!family)continue
  const k=t.planId+':'+family
  if(!familyMap.has(k))familyMap.set(k,[]);familyMap.get(k).push(t)
 }
 const heatWeeks=Array.from({length:Math.max(8,n)},(_,i)=>addDay(monday(end),-7*(Math.max(8,n)-1-i)))
 const heatRows=[...familyMap.values()].map(ts=>({name:ts[0].title,items:ts,cells:heatWeeks.map(w=>{
  const items=ts.filter(t=>inRange(t.dueDate,w,addDay(w,6)))
  const delayed=items.some(t=>t.status!=='done'&&t.dueDate<today||evidence(t)&&!punctual(t))
  const ok=items.length&&items.every(t=>punctual(t))
  return {items,state:delayed?'late':ok?'ok':items.length?'unknown':'empty'}
 })})).filter(r=>r.cells.some(c=>c.items.length)).sort((a,b)=>b.cells.filter(c=>c.state==='late').length-a.cells.filter(c=>c.state==='late').length)
 const eventRows=(events||[]).filter(e=>e.id&&e.status!=='cancelled'&&inRange(e.startDate,today,addDay(today,30))).map(e=>{
  const items=selected.filter(t=>t.eventId===e.id),done=items.filter(t=>t.status==='done'),pending=items.filter(t=>t.status!=='done')
  return {name:e.title+' · '+short(e.startDate),items,done,pending,value:pct(done.length,items.length),sort:-days(today,e.startDate),late:pending.filter(t=>t.dueDate&&t.dueDate<today).length}
 }).filter(e=>e.items.length).sort((a,b)=>b.sort-a.sort)
 return {start,end,today,cohort,active,late,inherited,blockedRows,risks,verified,onTime,currentDone,auditReady,audit,changes,rescheduled,weekRows,ownRows,impacted:sortRows(impacted),heatRows,heatWeeks,eventRows,planNames,ownerNames,all,selected,
  signals:[metric('Dependências pendentes',blockedRows,C.purple),metric('Não iniciadas · até 7 dias',active.filter(t=>near(t)&&t.status==='todo'),C.amber),metric('Sem responsável',active.filter(t=>!t.assignees?.length),C.red),metric('Sem atualização · 7+ dias',active.filter(stale),C.gray),metric('Reprogramadas',rescheduled,C.blue,auditReady?rescheduled.length:null)],
  teams:[...teamMap].map(([name,items])=>metric(name,items.filter(t=>t.status!=='done'),C.teal)).sort((a,b)=>b.value-a.value)}
}
const panel=(title,sub)=>{const p=E('section','pf-panel');p.append(E('h3','',title));if(sub)p.append(E('p','pf-caption',sub));return p}
const legend=(parent,series)=>{const l=E('div','pf-legend');for(const [name,color] of series){const s=E('span');const dot=E('i');dot.style.background=color;s.append(dot,document.createTextNode(name));l.append(s)}parent.append(l)}
function select(label,options,value,change){const l=E('label','pf-filter');l.append(E('span','',label));const s=E('select');for(const [v,n] of options){const o=E('option','',n);o.value=v;s.append(o)}s.value=value;s.onchange=()=>change(s.value);l.append(s);return l}
function svgEl(tag,attrs={},text){const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(text!==undefined)n.textContent=text;return n}
function horizontal(p,rows,series,detail,maxOverride){
 legend(p,series)
 if(!rows.length){p.append(E('p','pf-caption','Sem demandas neste recorte.'));return}
 const max=maxOverride||Math.max(1,...rows.flatMap(r=>r.values.filter(v=>v!==null)))
 const list=E('div','pf-bars')
 for(const row of rows){
  const line=E('div','pf-bar-group');line.append(E('span','pf-bar-name',row.name))
  row.values.forEach((v,i)=>{
   const b=btn('',()=>detail(row.name+' · '+series[i][0],row.sets?.[i]||row.items),'pf-bar-button')
   b.title=row.name+' · '+series[i][0]+': '+fmt(v);b.setAttribute('aria-label',b.title);b.disabled=v===null
   const rail=E('span','pf-rail'),fill=E('i');fill.style.background=series[i][1];fill.style.width=(v===null?0:Math.max(0,v/max*100))+'%';rail.append(fill)
   b.append(rail,E('strong','',fmt(v)+(maxOverride===100&&v!==null?'%':'')));line.append(b)
  });list.append(line)
 }p.append(list)
}
function columns(p,rows,series,detail){
 legend(p,series);const max=Math.max(1,...rows.flatMap(r=>r.values.filter(v=>v!==null)))
 const chart=E('div','pf-columns');chart.style.gridTemplateColumns='repeat('+rows.length+',minmax(35px,1fr))'
 for(const row of rows){const col=E('div','pf-col'),group=E('div','pf-col-group')
  row.values.forEach((v,i)=>{const b=btn('',()=>detail(row.name+' · '+series[i][0],row.sets?.[i]||row.items),'pf-column');b.disabled=v===null;b.title=series[i][0]+': '+fmt(v);b.setAttribute('aria-label',row.name+' '+b.title);const fill=E('i');fill.style.background=series[i][1];fill.style.height=(v===null?0:Math.max(1,100*v/max))+'%';b.append(fill,E('small','',fmt(v)));group.append(b)})
  col.append(group,E('span','',row.name));chart.append(col)
 }p.append(chart)
}
function line(p,rows,detail){
 const w=500,h=166,points=rows.map((r,i)=>({x:35+i*(w-65)/Math.max(1,rows.length-1),y:r.rate===null?null:136-r.rate*1.14,r}))
 const svg=svgEl('svg',{viewBox:'0 0 500 166',class:'pf-line',role:'img','aria-label':'Pontualidade semanal'})
 for(const v of [0,25,50,75,100]){const y=136-v*1.14;svg.append(svgEl('line',{x1:34,x2:475,y1:y,y2:y,stroke:'currentColor',opacity:'.12'}),svgEl('text',{x:2,y:y+4,fill:'currentColor','font-size':10},v+'%'))}
 let prev=null
 for(const o of points){svg.append(svgEl('text',{x:o.x,y:156,'text-anchor':'middle','font-size':10,fill:'currentColor'},o.r.name));if(o.y===null){prev=null;continue}if(prev)svg.append(svgEl('line',{x1:prev.x,y1:prev.y,x2:o.x,y2:o.y,stroke:C.green,'stroke-width':2.5}));const dot=svgEl('circle',{cx:o.x,cy:o.y,r:5,fill:C.green,tabindex:0,role:'button','aria-label':o.r.name+' '+o.r.rate+'%'});dot.append(svgEl('title',{},o.r.rate+'% · '+o.r.sample+' verificadas'));dot.onclick=()=>detail(o.r.name+' · entregas no prazo',o.r.sets[2]);dot.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();dot.onclick()}};svg.append(dot);prev=o}
 p.append(svg)
}
function donut(p,rows,detail){const sum=rows.reduce((s,r)=>s+r.value,0);const wrap=E('div','pf-donut-wrap'),ring=E('div','pf-donut'),center=E('div','pf-donut-center',sum);let from=0;const stops=[]
 for(const r of rows){if(!r.value)continue;const to=from+r.value/sum*100;stops.push(r.color+' '+from+'% '+to+'%');from=to}
 ring.style.background=stops.length?'conic-gradient('+stops.join(',')+')':'var(--ip-line)';ring.append(center);wrap.append(ring)
 const list=E('div','pf-donut-legend');for(const r of rows){const b=btn('',()=>detail(r.name,r.items),'pf-legend-button'),dot=E('i');dot.style.background=r.color;b.append(dot,E('span','',r.name),E('strong','',r.value));list.append(b)}wrap.append(list);p.append(wrap)}
/* PDF vetorial autocontido: fontes PDF padrão, gráficos e paginação, sem CDN. */
function downloadPDF(title,subtitle,blocks,details,today){
 const W=595,H=842,M=36, pages=[];let cmds=[],y=0
 const clean=s=>String(s??'').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/→/g,'>').replace(/✓/g,'OK').replace(/[^\x20-\xff]/g,'?')
 const hex=s=>Array.from(clean(s),ch=>ch.charCodeAt(0).toString(16).padStart(2,'0')).join('')
 const rgb=h=>[1,3,5].map(i=>(parseInt(h.slice(i,i+2),16)/255).toFixed(3)).join(' ')
 const ink='#23333b',muted='#65747b'
 function text(s,x,top,size=10,bold=false,color=ink){cmds.push('BT /'+(bold?'F2':'F1')+' '+size+' Tf '+rgb(color)+' rg 1 0 0 1 '+x+' '+(H-top)+' Tm <'+hex(s)+'> Tj ET')}
 function rect(x,top,w,h,color){if(w>0&&h>0)cmds.push(rgb(color)+' rg '+x+' '+(H-top-h)+' '+w+' '+h+' re f')}
 function wrap(s,n){const result=[];let line='';for(const word of clean(s).split(/\s+/)){if(word.length>n){if(line){result.push(line);line=''}for(let i=0;i<word.length;i+=n)result.push(word.slice(i,i+n));continue}if(line.length+word.length+1>n){result.push(line);line=word}else line+=(line?' ':'')+word}if(line)result.push(line);return result}
 function page(){if(cmds.length){text('IPCVT | Relatório de desempenho',M,H-20,8,false,muted);text(String(pages.length+1),W-M-12,H-20,8,false,muted);pages.push(cmds.join('\n'))}cmds=[];rect(M,24,W-2*M,4,C.green);text(title,M,50,17,true);let top=65;for(const s of wrap(subtitle,95)){text(s,M,top,9,false,muted);top+=12}y=top+16}
 function room(h){if(y+h>H-45)page()}
 function heading(s){room(42);text(s,M,y,13,true);y+=20}
 function note(s){for(const l of wrap(s,105)){room(13);text(l,M,y,8,false,muted);y+=12}}
 page()
 for(const b of blocks){heading(b.title);if(b.note)note(b.note)
  const max=b.max||Math.max(1,...b.rows.flatMap(r=>r.values.filter(v=>v!==null)))
  if(b.series.length>1){let x=M;for(const [name,color] of b.series){rect(x,y-8,7,7,color);text(name,x+10,y-1,8,false,muted);x+=Math.min(170,Math.max(70,name.length*4.4+21))}y+=12}
  if(!b.rows.length){note('Sem dados neste recorte.');y+=12;continue}
  for(const r of b.rows){const names=wrap(r.name,78);room(names.length*12+r.values.length*15+12);for(const s of names){text(s,M,y,9,true);y+=12}
   r.values.forEach((v,i)=>{rect(M,y-8,W-2*M-44,8,'#e7ebed');if(v!==null)rect(M,y-8,(W-2*M-44)*Math.max(0,v/max),8,b.series[i][1]);text(fmt(v)+(b.max===100&&v!==null?'%':''),W-M-38,y,9,true);y+=15});y+=5
  }y+=10
 }
 if(details.length){heading('Demandas do recorte detalhado');for(const t of details){const ls=wrap(t.title+' | '+people(t)+' | '+status(t)+' | '+labelDate(t.dueDate),95);room(ls.length*12+8);for(const s of ls){text(s,M,y,9);y+=12}y+=5}}
 page()
 const objects=['','<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>']
 const ids=[];for(const stream of pages){const id=objects.length;ids.push(id);objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents '+(id+1)+' 0 R >>','<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream')}
 objects[2]='<< /Type /Pages /Count '+ids.length+' /Kids ['+ids.map(id=>id+' 0 R').join(' ')+'] >>'
 let out='%PDF-1.4\n',offsets=[0];for(let i=1;i<objects.length;i++){offsets[i]=out.length;out+=i+' 0 obj\n'+objects[i]+'\nendobj\n'}const xref=out.length;out+='xref\n0 '+objects.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF'
 const uri=URL.createObjectURL(new Blob([out],{type:'application/pdf'})),a=E('a');a.href=uri;a.download='IPCVT-desempenho-'+today+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(uri),30000)
}
export function renderPerformanceDashboard(args){
 const {content,plans=[],today,openTask,rerender}=args
 const m=performanceModel(args),root=E('div','ip-report pf-report'),pdf=[],header=E('header','pf-header'),title=E('div')
 title.append(E('h2','','Painel de desempenho'),E('p','pf-caption',labelDate(m.start)+' a '+labelDate(m.end)+' · situação atual dos prazos do recorte'))
 const filters=E('div','pf-filters'),set=(k,v)=>{F[k]=v;rerender()}
 filters.append(select('Período',[['week','Esta semana'],['last','Semana anterior'],['4','Últimas 4 semanas'],['8','Últimas 8 semanas'],['12','Últimas 12 semanas']],F.period,v=>set('period',v)),select('Plano',[['','Todos'],...plans.filter(p=>!p.deleted).map(p=>[p.id,p.name])],F.plan,v=>set('plan',v)),select('Equipe',[['','Todas'],...[...new Set(m.all.map(t=>t.team||'Sem equipe'))].sort().map(t=>[t,t])],F.team,v=>set('team',v)),select('Responsável',[['','Todos'],['__none','Sem responsável'],...[...m.ownerNames].sort((a,b)=>a[1].localeCompare(b[1])).map(x=>x)],F.owner,v=>set('owner',v)))
 const exportBtn=btn('Exportar PDF',()=>{const filterText=[F.plan?m.planNames.get(F.plan):'Todos os planos',F.team||'Todas as equipes',F.owner?m.ownerNames.get(F.owner)||'Sem responsável':'Todos os responsáveis'].join(' | ');downloadPDF('Painel de desempenho IPCVT',labelDate(m.start)+' a '+labelDate(m.end)+' | '+filterText+' | Gerado em '+labelDate(today),pdf,detailItems,today)},'pf-button pf-primary')
 filters.append(btn('Limpar',()=>{Object.assign(F,{period:'week',plan:'',team:'',owner:''});rerender()}),exportBtn);header.append(title,filters);root.append(header)
 const detailPanel=panel('Demandas do recorte'),detailList=E('div','pf-detail-list');detailPanel.hidden=true;detailPanel.append(detailList);let detailItems=[]
 function detail(name,items){detailItems=uniq(items||[]);detailPanel.querySelector('h3').textContent=name+' · '+detailItems.length;detailPanel.hidden=false;detailList.replaceChildren();if(!detailItems.length)detailList.append(E('p','pf-caption','Nenhuma demanda.'));for(const t of detailItems){const b=btn('',()=>openTask(t),'pf-detail-row');b.append(E('strong','',t.title),E('small','',people(t)+' · '+status(t)+' · '+labelDate(t.dueDate)));detailList.append(b)}detailPanel.scrollIntoView({behavior:'smooth',block:'start'})}
 const metrics=[metric('Planejadas',m.cohort,C.gray),metric('Concluídas',m.currentDone,C.green),metric('Pontualidade',m.onTime,C.green,pct(m.onTime.length,m.verified.length)),metric('Atrasadas',m.late,C.red),metric('Bloqueadas',m.blockedRows,C.purple),metric('Em risco',m.risks,C.amber),metric('Herdadas',m.inherited,C.red)]
 const kpis=E('div','pf-kpis');for(const r of metrics){const b=btn('',()=>detail(r.name,r.items),'pf-kpi');b.style.borderTopColor=r.color;b.append(E('span','',r.name),E('strong','',fmt(r.value)+(r.name==='Pontualidade'&&r.value!==null?'%':'')));if(r.name==='Pontualidade')b.append(E('small','',m.verified.length+' conclusões verificadas'));kpis.append(b)}root.append(kpis)
 pdf.push({title:'Indicadores do recorte',note:'Atrasadas, bloqueadas, risco e herdadas: carteira aberta até o fim do recorte. Pontualidade: '+m.verified.length+' conclusões com evidência.',series:[['Demandas',C.green]],rows:metrics.map(r=>({name:r.name+(r.name==='Pontualidade'?' (%)':''),values:[r.value]}))})
 const section=(name)=>{root.append(E('h3','pf-section-title',name));const g=E('div','pf-grid');root.append(g);return g}
 function chart(g,title,rows,series,opts={}){const p=panel(title,opts.note);(opts.columns?columns:horizontal)(p,rows,series,detail,opts.max);g.append(p);pdf.push({title,rows,series,max:opts.max,note:opts.note})}
 const single=(rows)=>rows.map(r=>({...r,values:[r.value],sets:[r.items]}))
 const overview=section('Desempenho semanal')
 const statusRows=[metric('Concluídas',m.currentDone,C.green),metric('Em andamento',m.cohort.filter(t=>t.status==='doing'),C.blue),metric('A fazer',m.cohort.filter(t=>!['done','doing'].includes(t.status)),C.gray)]
 const pie=panel('Situação das demandas');donut(pie,statusRows,detail);overview.append(pie);pdf.push({title:'Situação das demandas',rows:single(statusRows),series:[['Demandas',C.green]]})
 const lp=panel('Evolução da pontualidade','Amostra auditável; lacunas significam ausência de evidência.');line(lp,m.weekRows,detail);overview.append(lp);pdf.push({title:'Pontualidade semanal',rows:m.weekRows.map(r=>({name:r.name+' ('+r.sample+' verificadas)',values:[r.rate]})),series:[['No prazo',C.green]],max:100})
 chart(overview,'Planejado × concluído × no prazo',m.weekRows,[['Planejado',C.gray],['Concluído',C.blue],['No prazo',C.green]],{columns:true,note:'Agrupado pelo prazo atual; conclusão por situação atual e pontualidade auditada.'})
 chart(overview,'Pendências vencidas por semana de prazo',m.weekRows.map(r=>({name:r.name,values:[r.over.length],items:r.over})),[['Vencidas',C.red]],{columns:true,note:'Pendências ainda abertas hoje; não é saldo histórico.'})
 const own=section('Responsáveis e carga')
 chart(own,'Pontualidade individual',m.ownRows.map(r=>({name:r.name+' ('+r.known.length+')',values:[r.rate],items:r.ok})),[['No prazo',C.green]],{max:100,note:'Amostra auditável por responsável atual; tarefas compartilhadas contam para cada pessoa.'})
 chart(own,'Atrasos sem bloqueio × atrasos bloqueados',m.ownRows.map(r=>({name:r.name,values:[r.lateOwn.length,r.lateBlocked.length],sets:[r.lateOwn,r.lateBlocked]})),[['Sem bloqueio',C.red],['Com bloqueio',C.purple]],{note:'Situação atual não prova culpa nem a causa histórica do atraso.'})
 chart(own,'Atraso médio das pendências',m.ownRows.map(r=>({name:r.name,values:[r.delay===null?null:Math.round(r.delay*10)/10],items:r.overdue})),[['Dias',C.red]])
 chart(own,'Carga por responsável',m.ownRows.map(r=>({name:r.name,values:[r.completed.length,r.open.length,r.overdue.length],sets:[r.completed,r.open,r.overdue]})),[['Concluídas',C.green],['Pendentes',C.blue],['Atrasadas',C.red]])
 chart(own,'Carga aberta por equipe',single(m.teams),[['Demandas',C.teal]])
 const bottlenecks=section('Gargalos e riscos')
 chart(bottlenecks,'Impacto das predecessoras pendentes',m.impacted.map(r=>({name:r.name+' · '+r.direct+' diretas',values:[r.value],items:r.items})),[['Demandas afetadas',C.red]],{note:'Alcance direto e indireto, sem repetir a mesma demanda.'})
 chart(bottlenecks,'Sinais de dificuldade',single(m.signals),[['Demandas',C.amber]],{note:'As categorias podem se sobrepor.'})
 const recurrence=section('Rotinas recorrentes'),heat=panel('Reincidência por semana','Verde: no prazo comprovado · Vermelho: atraso · Cinza: sem avaliação · —: sem ocorrência')
 const sc=E('div','pf-heat-scroll'),table=E('table','pf-heat'),thead=E('thead'),tr=E('tr');tr.append(E('th','','Demanda'));m.heatWeeks.forEach(w=>tr.append(E('th','',short(w))));thead.append(tr);table.append(thead);const tb=E('tbody')
 for(const r of m.heatRows){const row=E('tr');row.append(E('th','',r.name));r.cells.forEach((cell,i)=>{const td=E('td'),b=btn(cell.state==='empty'?'—':cell.state==='ok'?'✓':cell.state==='late'?'!':'?',()=>detail(r.name+' · '+short(m.heatWeeks[i]),cell.items),'pf-heat-cell is-'+cell.state);b.disabled=!cell.items.length;b.title=r.name+' · '+short(m.heatWeeks[i]);td.append(b);row.append(td)});tb.append(row)}table.append(tb);sc.append(table);heat.append(sc);if(!m.heatRows.length)heat.append(E('p','pf-caption','Nenhuma ocorrência recorrente neste recorte.'));recurrence.append(heat)
 pdf.push({title:'Reincidência de atrasos',series:[['Semanas com atraso',C.red],['Semanas no prazo comprovado',C.green]],rows:m.heatRows.map(r=>({name:r.name,values:[r.cells.filter(c=>c.state==='late').length,r.cells.filter(c=>c.state==='ok').length]})),note:'Resumo do mapa de calor; semanas sem avaliação não entram na contagem.'})
 const events=section('Prontidão dos próximos eventos')
 chart(events,'Eventos com demandas vinculadas · 30 dias',m.eventRows.map(r=>({name:r.name+' · '+r.late+' vencidas',values:[r.value],items:r.items})),[['Concluídas',C.green]],{max:100})
 const history=E('details','pf-panel pf-history');history.append(E('summary','','Histórico de alterações · '+m.changes.length+' registros no recorte'))
 for(const a of m.changes){const t=m.selected.find(x=>x.id===a.entityId);const b=btn('',()=>t&&openTask(t),'pf-detail-row');b.append(E('strong','',a.title||t?.title||'Demanda'),E('small','',labelDate(dateOf(a))+' · '+({completed:'Concluiu',reopened:'Reabriu',updated:'Editou',created:'Criou',deleted:'Excluiu'}[a.action]||a.action)+' · '+(a.actor||'')));for(const c of a.changes||[]){if(c.field==='dueDate')b.append(E('small','','Prazo: '+(c.before||'—')+' → '+(c.after||'—')))}history.append(b)}
 root.append(history,detailPanel,E('p','pf-caption',m.auditReady?'Histórico limitado aos 500 registros mais recentes. Prazos atuais, responsáveis atuais e ocorrências existentes; sem reconstrução de baselines anteriores.':'Histórico indisponível ou carregando: pontualidade e reprogramações não avaliadas.'));content.append(root)
}
