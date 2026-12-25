import {useEffect,useRef,useState,type ReactNode} from 'react';
import {Sprout,ArrowDownToLine,Plus,Check,Minus,Pause,Play,Pencil,ChevronLeft,ChevronRight,X,CalendarDays,RotateCcw,Leaf,ArrowRight,NotebookPen} from 'lucide-react';
import {habitSchema,formatDate,shiftDate,today,weekStart,type Habit,type HabitLog,type TrackerState} from './lib/model';
import {habitSummary,isPaused,isPlanned,previousPlanned,reviseSchedule,scheduleAt} from './lib/habits';
import {INTL_LOCALES,useLocale,useT,type MessageKey, LocalText } from './i18n/index.ts';
import {useDialogTrap} from './components/useDialogTrap';
import './habits.css';
type T=(key:MessageKey,params?:Record<string,string|number>)=>string;
// Week arrows keep the weekday (no jump to Monday); the next week never goes past today.
const minDate=(a:string,b:string)=>a<b?a:b;
const WEEKDAYS:{id:number;key:MessageKey}[]=[{id:1,key:'habit.wd1'},{id:2,key:'habit.wd2'},{id:3,key:'habit.wd3'},{id:4,key:'habit.wd4'},{id:5,key:'habit.wd5'},{id:6,key:'habit.wd6'},{id:0,key:'habit.wd0'}];
const AREA_KEYS:MessageKey[]=['habit.area1','habit.area2','habit.area3','habit.area4','habit.area5','habit.area6','habit.area7'];
const OBSTACLE_KEYS:MessageKey[]=['habit.obs1','habit.obs2','habit.obs3','habit.obs4','habit.obs5'];
type Props={state:TrackerState;date:string;onDate:(date:string)=>void;save:(state:TrackerState,message?:string)=>Promise<boolean>;saving:boolean;readOnly?:boolean;error:string;onEditing:(editing:boolean)=>void};
type HabitModal={type:'habit';habit?:Habit;template?:Partial<Habit>}|{type:'log';habit:Habit}|{type:'review'}|null;
const templates=(t:T):Partial<Habit>[]=>[
  {name:t('habit.tpl1Name'),kind:'build',area:t('habit.area1'),cue:t('habit.tpl1Cue'),smallStep:t('habit.tpl1Step'),environment:t('habit.tpl1Env')},
  {name:t('habit.tpl2Name'),kind:'build',area:t('habit.area2'),cue:t('habit.tpl2Cue'),smallStep:t('habit.tpl2Step')},
  {name:t('habit.tpl3Name'),kind:'break',area:t('habit.area3'),cue:t('habit.tpl3Cue'),smallStep:t('habit.tpl3Step'),environment:t('habit.tpl3Env')},
];
function Field({label,children,hint}:{label:string;children:ReactNode;hint?:string}){return <label className="field"><span>{label}</span>{children}{hint&&<small>{hint}</small>}</label>;}
function statusLabel(t:T,status:HabitLog['status'],kind:Habit['kind']){const build=kind==='build';return t(({done:build?'habit.statusDoneBuild':'habit.statusDoneBreak',minimum:build?'habit.statusMinBuild':'habit.statusMinBreak',missed:'habit.statusMissed',skip:'habit.statusSkip'} as const)[status]);}
function HabitDialog({title,children,onClose,saving}:{title:string;children:ReactNode;onClose:()=>void;saving:boolean}){
  const t=useT();
  const dialogRef=useRef<HTMLElement>(null);
  useDialogTrap({active:true,dialogRef,onClose,disabled:saving});
  return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving)onClose();}}><section ref={dialogRef} className="modal habit-dialog" role="dialog" aria-modal="true" aria-labelledby="habit-dialog-title" data-habit-dialog><header><div><span className="little-label">{t('habit.dialogEyebrow')}</span><h2 id="habit-dialog-title">{title}</h2></div><button className="icon-button" aria-label={t('habit.closeDialog')} disabled={saving} onClick={onClose}><X size={21}/></button></header>{children}</section></div>;
}
export function HabitWeekOverview({state,week}:{state:TrackerState;week:string}){
  const t=useT(),intl=INTL_LOCALES[useLocale().locale];
  if(!state.habits.length)return null;
  const rows=state.habits.map(h=>({h,s:habitSummary(h,state.habitDays,week,shiftDate(week,6))})).filter(r=>r.s.planned||r.s.extra);
  return <section className="card habit-week"><div className="card-heading"><div><h2>{t('habit.ovTitle')}</h2><p>{t('habit.ovSub',{from:formatDate(week,false,intl),to:formatDate(shiftDate(week,6),false,intl)})}</p></div><Sprout size={21}/></div>{rows.length?<div className="table-scroll"><table><thead><tr><th>{t('habit.colHabit')}</th><th>{t('habit.colPlanned')}</th><th>{t('habit.colDone')}</th><th>{t('habit.colMinimum')}</th><th>{t('habit.colOther')}</th></tr></thead><tbody>{rows.map(({h,s})=><tr key={h.id}><td>{h.name}<small>{h.kind==='build'?t('habit.kindBuild'):t('habit.kindBreak')}</small></td><td>{s.planned}</td><td>{s.done}</td><td>{s.minimum}</td><td><span>{t('habit.ovMissedSkip',{missed:s.missed,skip:s.skip})}</span><small>{t('habit.ovUnknown',{count:s.unknown})}{s.extra?t('habit.ovExtra',{count:s.extra}):''}</small></td></tr>)}</tbody></table></div>:<p className="helper">{t('habit.ovEmpty')}</p>}<p className="helper">{t('habit.ovNote')}</p></section>;
}
export default function Habits({state,date,onDate,save,saving,readOnly=false,error,onEditing}:Props){
  const t=useT(),intl=INTL_LOCALES[useLocale().locale];
  const [filter,setFilter]=useState('all'),[search,setSearch]=useState(''),[modal,setModal]=useState<HabitModal>(null),[formError,setFormError]=useState('');
  const latest=useRef(state);latest.current=state;
  const locked=saving||readOnly;
  const week=weekStart(date),end=shiftDate(week,6),isFuture=date>today(),isFutureWeek=week>weekStart(today());
  const fmt=(d:string)=>formatDate(d,false,intl);
  useEffect(()=>{onEditing(!!modal);return()=>onEditing(false);},[!!modal,onEditing]);
  useEffect(()=>{setFormError('');},[date]);
  const open=(m:HabitModal)=>{if(readOnly)return;setFormError('');setModal(m);};
  const close=()=>{setFormError('');setModal(null);};
  async function mark(habit:Habit,status:HabitLog['status'],note?:string,obstacle?:string){
    if(readOnly)return false;
    if(date>today()){setFormError(t('habit.errFutureLog'));return false;}
    if(date<habit.schedules[0].from){setFormError(t('habit.errBeforeStart'));return false;}
    const current=latest.current,day=current.habitDays[date]??{logs:{}},old=day.logs[habit.id];
    return save({...current,habitDays:{...current.habitDays,[date]:{...day,logs:{...day.logs,[habit.id]:{status,note:note??old?.note??'',obstacle:obstacle??old?.obstacle??''}}}}},t('habit.msgSaved'));
  }
  async function pauseHabit(habit:Habit){
    if(readOnly)return;
    const paused=isPaused(habit,today());
    if(!paused&&!confirm(t('habit.confirmPause')))return;
    const current=latest.current,pauses=paused?habit.pauses.map(p=>p.to===null?{...p,to:today()}:p):[...habit.pauses,{from:today(),to:null}];
    await save({...current,habits:current.habits.map(h=>h.id===habit.id?{...habit,pauses}:h)},paused?t('habit.msgResumed'):t('habit.msgPaused'));
  }
  async function submitHabit(form:HTMLFormElement){
    if(readOnly)return;
    const f=new FormData(form),old=modal?.type==='habit'?modal.habit:undefined,current=latest.current;
    if(!old&&current.habits.length>=50){setFormError(t('habit.errMax50'));return;}
    const selected=f.getAll('weekday').map(Number);if(!selected.length){setFormError(t('habit.errNoDay'));return;}
    const plans=old?reviseSchedule(old,old.schedules[0].from>today()?old.schedules[0].from:today(),selected):[{from:String(f.get('startsOn')),days:selected}];
    const parsed=habitSchema.safeParse({id:old?.id??crypto.randomUUID(),name:f.get('name'),kind:old?.kind??f.get('kind'),area:f.get('area'),why:f.get('why')??'',identity:f.get('identity')??'',cue:f.get('cue'),place:f.get('place'),smallStep:f.get('smallStep'),environment:f.get('environment')??'',reward:f.get('reward')??'',schedules:plans,pauses:old?.pauses??[]});
    if(!parsed.success){setFormError(parsed.error.issues[0]?.message??t('habit.errCheckFields'));return;}
    if(await save({...current,habits:old?current.habits.map(h=>h.id===old.id?parsed.data:h):[...current.habits,parsed.data]},old?t('habit.msgUpdated'):t('habit.msgAdded')))close();
  }
  const visible=state.habits.filter(h=>(filter==='paused'?isPaused(h,date):!isPaused(h,date))&&(filter!=='build'&&filter!=='break'||h.kind===filter)&&`${h.name} ${h.area}`.toLocaleLowerCase(intl).includes(search.toLocaleLowerCase(intl)));
  const due=state.habits.filter(h=>isPlanned(h,date));
  const done=due.filter(h=>state.habitDays[date]?.logs[h.id]?.status==='done').length;
  const minimum=due.filter(h=>state.habitDays[date]?.logs[h.id]?.status==='minimum').length;
  const reviewed=state.habitDays[week]?.review;
  return <div className="habits-page"><div className="habits-toolbar"><div className="date-nav"><button className="icon-button" aria-label={t('habit.prevDay')} onClick={()=>onDate(shiftDate(date,-1))}><ChevronLeft size={18}/></button><label><CalendarDays size={16}/><input aria-label={t('habit.dayLabel')} type="date" value={date} max={today()} onChange={e=>{if(e.target.value)onDate(e.target.value);}}/></label><button className="icon-button" aria-label={t('habit.nextDay')} disabled={date>=today()} onClick={()=>onDate(shiftDate(date,1))}><ChevronRight size={18}/></button>{date!==today()&&<button className="text-button" onClick={()=>onDate(today())}>{t('habit.todayBtn')}</button>}</div><button className="button primary" disabled={locked} onClick={()=>open({type:'habit'})}><Plus size={17}/>{t('habit.add')}</button></div>
    {!modal&&formError&&<div className="error-banner" role="alert"><span><LocalText text={formError} /></span><button className="icon-button" onClick={()=>setFormError('')} aria-label={t('habit.dismiss')}><X size={17}/></button></div>}
    {!state.habits.length?<section className="card habits-welcome"><div className="habit-welcome-icon"><Sprout size={34}/></div><h2>{t('habit.welcomeTitle')}</h2><p>{t('habit.welcomeText')}</p><div className="habit-templates">{templates(t).map((tpl,i)=><button key={i} disabled={locked} onClick={()=>open({type:'habit',template:tpl})}><span>{i===2?<ArrowDownToLine size={20}/>:<Sprout size={20}/>}</span><strong>{tpl.name}</strong><small>{i===2?t('habit.tplTagBreak'):t('habit.tplTagBuild')}</small><ArrowRight size={15}/></button>)}</div><p className="helper">{t('habit.welcomeHelper')}</p></section>:<>
    <div className="habit-day-summary"><Leaf size={20}/><div><strong>{due.length?t('habit.daySummary',{due:due.length,done,minimum}):t('habit.dayNone')}</strong></div></div>
    <div className="habits-filters"><div className="habit-filter-buttons">{[{id:'all',label:t('habit.filterAll')},{id:'build',label:t('habit.kindBuild')},{id:'break',label:t('habit.kindBreak')},{id:'paused',label:t('habit.filterPaused')}].map(f=><button className={filter===f.id?'selected':''} onClick={()=>setFilter(f.id)} key={f.id}>{f.label}</button>)}</div><input aria-label={t('habit.searchLabel')} placeholder={t('habit.searchPlaceholder')} value={search} onChange={e=>setSearch(e.target.value)}/></div>
    <div className="habit-cards">{visible.map(h=>{
      const log=state.habitDays[date]?.logs[h.id],planned=isPlanned(h,date),paused=isPaused(h,date),beforeStart=date<h.schedules[0].from,prior=previousPlanned(h,date),priorLog=prior?state.habitDays[prior]?.logs[h.id]:undefined;
      const comeback=planned&&!log&&prior&&(priorLog?.status==='missed'||!priorLog);
      return <article className={'card habit-card '+(h.kind==='break'?'habit-break':'')} key={h.id}>
        <div className="habit-card-heading"><span className="habit-symbol">{h.kind==='build'?<Sprout size={23}/>:<ArrowDownToLine size={23}/>}</span><div><span className="little-label">{h.kind==='build'?t('habit.kindBuildUpper'):t('habit.kindBreakUpper')}{h.area?' · '+h.area:''}</span><h2>{h.name}</h2></div><button className="icon-button" aria-label={t('habit.editAria',{name:h.name})} disabled={locked} onClick={()=>open({type:'habit',habit:h})}><Pencil size={16}/></button></div>
        {h.cue&&<div className="habit-cue"><small>{t('habit.cueLabel')}</small><p>{h.cue}{h.place?' · '+h.place:''}</p></div>}
        <div className="habit-small-step"><span>{h.kind==='build'?t('habit.stepBuild'):t('habit.stepBreak')}</span><strong>{h.smallStep}</strong></div>
        {comeback&&<div className="habit-comeback"><RotateCcw size={15}/><p>{priorLog?.status==='missed'?t('habit.comebackMissed'):t('habit.comebackNone')} {t('habit.comebackTail')}</p></div>}
        {log&&<div className={'habit-log-tag '+log.status}><Check size={13}/>{statusLabel(t,log.status,h.kind)}{!planned&&<small>{t('habit.offPlanTag')}</small>}</div>}
        {paused?<p className="habit-paused-note">{t('habit.pausedNote')}</p>:beforeStart?<p className="helper">{t('habit.startsOn',{date:fmt(h.schedules[0].from)})}</p>:isFuture?<p className="helper">{t('habit.futureNote')}</p>:<><div className="habit-quick-actions"><button className={'button '+(log?.status==='done'?'primary':'secondary')} disabled={locked} onClick={()=>mark(h,'done')}><Check size={16}/>{h.kind==='build'?t('habit.statusDoneBuild'):t('habit.statusDoneBreak')}</button><button className={'button '+(log?.status==='minimum'?'primary':'secondary')} disabled={locked} onClick={()=>mark(h,'minimum')}>{h.kind==='build'?t('habit.btnMinBuild'):t('habit.statusMinBreak')}</button></div>{!planned&&!log&&<p className="helper">{t('habit.offPlanHelp')}</p>}</>}
        <div className="habit-calendar" aria-label={t('habit.weekAria',{name:h.name})}>{Array.from({length:7},(_,i)=>{const d=shiftDate(week,i),l=state.habitDays[d]?.logs[h.id],scheduled=isPlanned(h,d),future=d>today();return <button key={d} className={`${l?.status??(scheduled?'unknown':'off')} ${d===date?'current':''}`} disabled={future||d<h.schedules[0].from} aria-label={t('habit.cellAria',{name:h.name,date:fmt(d),state:future?t('habit.cellFuture'):l?statusLabel(t,l.status,h.kind):scheduled?t('habit.cellNone'):t('habit.cellOff')})} onClick={()=>onDate(d)}><small>{t(WEEKDAYS[i].key)}</small><span>{l?.status==='done'?<Check size={15}/>:l?.status==='minimum'?<Leaf size={14}/>:l?.status==='missed'?<RotateCcw size={13}/>:l?.status==='skip'?<Pause size={13}/>:<Minus size={12}/>}</span></button>;})}</div>
        <div className="habit-card-footer"><button className="text-button" disabled={beforeStart||isFuture||locked} onClick={()=>open({type:'log',habit:h})}><NotebookPen size={14}/>{t('habit.logBtn')}</button><button className="text-button" disabled={locked} onClick={()=>pauseHabit(h)}>{isPaused(h,today())?<Play size={13}/>:<Pause size={13}/>} {isPaused(h,today())?t('habit.resume'):t('habit.pause')}</button></div>
        {(h.environment||h.reward||h.why||h.identity||log?.note||log?.obstacle)&&<details className="habit-details"><summary>{t('habit.detailsSummary')}</summary>{h.why&&<p><strong>{t('habit.whyLabel')}</strong> {h.why}</p>}{h.identity&&<p><strong>{t('habit.identityLabel')}</strong> {h.identity}</p>}{h.environment&&<p><strong>{t('habit.envLabel')}</strong> {h.environment}</p>}{h.reward&&<p><strong>{t('habit.rewardLabel')}</strong> {h.reward}</p>}{log?.note&&<p><strong>{t('habit.noteLabel')}</strong> {log.note}</p>}{log?.obstacle&&<p><strong>{t('habit.obstacleLabel')}</strong> {log.obstacle}</p>}</details>}
      </article>;
    })}</div>{!visible.length&&<div className="empty"><Leaf size={25}/><p>{t('habit.noFilter')}</p></div>}
    <div className="habits-week-toolbar"><div className="date-nav"><button className="icon-button" aria-label={t('habit.prevWeek')} onClick={()=>onDate(shiftDate(date,-7))}><ChevronLeft size={18}/></button><strong>{fmt(week)} – {fmt(end)}</strong><button className="icon-button" aria-label={t('habit.nextWeek')} disabled={week>=weekStart(today())} onClick={()=>onDate(minDate(shiftDate(date,7),today()))}><ChevronRight size={18}/></button></div><button className="text-button" disabled={isFutureWeek||locked} onClick={()=>open({type:'review'})}><NotebookPen size={16}/>{reviewed?t('habit.reviewEdit'):t('habit.reviewNew')}</button></div>
    <HabitWeekOverview state={state} week={week}/>
    {reviewed&&<section className="card habit-review"><h2>{t('habit.reviewTitle')}</h2>{reviewed.worked&&<p><strong>{t('habit.reviewWorked')}</strong> {reviewed.worked}</p>}{reviewed.blocked&&<p><strong>{t('habit.obstacleLabel')}</strong> {reviewed.blocked}</p>}{reviewed.change&&<p><strong>{t('habit.reviewChange')}</strong> {reviewed.change}</p>}</section>}
    </>}
    {modal&&<HabitDialog title={modal.type==='habit'?(modal.habit?t('habit.modalEdit'):t('habit.modalNew')):modal.type==='log'?`${modal.habit.name} · ${fmt(date)}`:t('habit.reviewNew')} saving={saving} onClose={close}>
      {(formError||error)&&<div className="error-banner" role="alert"><LocalText text={formError||error} /></div>}
      {modal.type==='habit'&&<HabitForm habit={modal.habit} template={modal.template} saving={locked} submit={submitHabit}/>}
      {modal.type==='log'&&<form onSubmit={async e=>{e.preventDefault();if(readOnly)return;const f=new FormData(e.currentTarget);if(await mark(modal.habit,String(f.get('status')) as HabitLog['status'],String(f.get('note')),String(f.get('obstacle'))))close();}}><Field label={t('habit.logHow')}><select name="status" defaultValue={state.habitDays[date]?.logs[modal.habit.id]?.status??'done'}>{(['done','minimum','missed','skip'] as const).map(s=><option value={s} key={s}>{statusLabel(t,s,modal.habit.kind)}</option>)}</select></Field><Field label={t('habit.logNoteLabel')}><textarea name="note" rows={3} maxLength={1000} defaultValue={state.habitDays[date]?.logs[modal.habit.id]?.note??''} placeholder={t('habit.logNotePh')}/></Field><Field label={t('habit.logObstacleLabel')}><input name="obstacle" list="habit-obstacles" maxLength={300} defaultValue={state.habitDays[date]?.logs[modal.habit.id]?.obstacle??''} placeholder={t('habit.logObstaclePh')}/><datalist id="habit-obstacles">{OBSTACLE_KEYS.map(k=><option key={k}>{t(k)}</option>)}</datalist></Field><button className="button primary full" disabled={locked}>{t('habit.logSave')}</button>{state.habitDays[date]?.logs[modal.habit.id]&&<button className="text-button danger" type="button" disabled={locked} onClick={async()=>{if(readOnly||!confirm(t('habit.logRemoveConfirm')))return;const current=latest.current,day=current.habitDays[date],logs={...day.logs};delete logs[modal.habit.id];if(await save({...current,habitDays:{...current.habitDays,[date]:{...day,logs}}},t('habit.msgLogRemoved')))close();}}>{t('habit.logRemove')}</button>}</form>}
      {modal.type==='review'&&<form onSubmit={async e=>{e.preventDefault();if(readOnly)return;if(isFutureWeek){setFormError(t('habit.errFutureReview'));return;}const f=new FormData(e.currentTarget),current=latest.current,day=current.habitDays[week]??{logs:{}};if(await save({...current,habitDays:{...current.habitDays,[week]:{...day,review:{worked:String(f.get('worked')),blocked:String(f.get('blocked')),change:String(f.get('change'))}}}},t('habit.msgReviewSaved')))close();}}><p className="helper">{t('habit.reviewHelp',{from:fmt(week),to:fmt(end)})}</p><Field label={t('habit.reviewQ1')}><textarea name="worked" maxLength={1000} rows={3} defaultValue={reviewed?.worked??''}/></Field><Field label={t('habit.reviewQ2')}><textarea name="blocked" maxLength={1000} rows={3} defaultValue={reviewed?.blocked??''}/></Field><Field label={t('habit.reviewQ3')}><textarea name="change" maxLength={1000} rows={3} defaultValue={reviewed?.change??''} placeholder={t('habit.reviewPh')}/></Field><button className="button primary full" disabled={locked}>{t('habit.reviewSave')}</button></form>}
    </HabitDialog>}
  </div>;
}
function HabitForm({habit,template,saving,submit}:{habit?:Habit;template?:Partial<Habit>;saving:boolean;submit:(form:HTMLFormElement)=>void}){
  const t=useT();
  const draft=habit??template,[kind,setKind]=useState<Habit['kind']>(draft?.kind??'build');
  const selected=habit?(scheduleAt(habit,today())??habit.schedules[0]).days:[0,1,2,3,4,5,6];
  const build=kind==='build';
  return <form onSubmit={e=>{e.preventDefault();submit(e.currentTarget);}}><div className="form-grid"><Field label={t('habit.fGoal')}><select name="kind" value={kind} disabled={!!habit} onChange={e=>setKind(e.target.value as Habit['kind'])}><option value="build">{t('habit.fGoalBuild')}</option><option value="break">{t('habit.fGoalBreak')}</option></select></Field><Field label={t('habit.fArea')}><input name="area" list="habit-areas" maxLength={100} defaultValue={draft?.area??''} placeholder={t('habit.fAreaPh')}/><datalist id="habit-areas">{AREA_KEYS.map(k=><option key={k}>{t(k)}</option>)}</datalist></Field></div><Field label={t('habit.fName')}><input name="name" required maxLength={100} defaultValue={draft?.name??''} placeholder={build?t('habit.fNamePhBuild'):t('habit.fNamePhBreak')}/></Field><Field label={t('habit.fCue')}><input name="cue" maxLength={300} defaultValue={draft?.cue??''} placeholder={t('habit.fCuePh')}/></Field><Field label={build?t('habit.fStepBuild'):t('habit.fStepBreak')} hint={build?t('habit.fStepHintBuild'):t('habit.fStepHintBreak')}><input name="smallStep" required maxLength={300} defaultValue={draft?.smallStep??''} placeholder={build?t('habit.fStepPhBuild'):t('habit.fStepPhBreak')}/></Field><Field label={t('habit.fPlace')}><input name="place" maxLength={200} defaultValue={draft?.place??''} placeholder={t('habit.fPlacePh')}/></Field><fieldset className="habit-weekday-picker"><legend>{t('habit.fDays')}</legend>{WEEKDAYS.map(d=><label key={d.id}><input type="checkbox" name="weekday" value={d.id} defaultChecked={selected.includes(d.id)}/><span>{t(d.key)}</span></label>)}</fieldset>{!habit&&<Field label={t('habit.fStart')}><input type="date" name="startsOn" required defaultValue={today()}/></Field>}{habit&&<p className="helper">{t('habit.fPlanHelp')}</p>}<details className="learning-details"><summary>{t('habit.fMore')} <span>{t('habit.optional')}</span></summary><Field label={t('habit.fWhy')}><textarea name="why" maxLength={500} rows={2} defaultValue={draft?.why??''}/></Field><Field label={t('habit.identityLabelShort')}><input name="identity" maxLength={300} defaultValue={draft?.identity??''} placeholder={t('habit.fIdentityPh')}/></Field><Field label={build?t('habit.fEnvBuild'):t('habit.fEnvBreak')}><textarea name="environment" maxLength={500} rows={2} defaultValue={draft?.environment??''} placeholder={build?t('habit.fEnvPhBuild'):t('habit.fEnvPhBreak')}/></Field><Field label={t('habit.fReward')}><input name="reward" maxLength={300} defaultValue={draft?.reward??''} placeholder={t('habit.fRewardPh')}/></Field></details><button className="button primary full" disabled={saving}>{habit?t('habit.fUpdate'):t('habit.fCreate')}</button></form>;
}
