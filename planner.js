import { createPlannerStore } from './planner-store.js?v=20261117-source-settings-v1'
import { renderTaskActivity } from './planner-reports.js?v=20261129-tarefas-equipes'
import { renderPerformanceDashboard } from './planner-performance.js?v=20261129-weekly-v1'
import { downloadProjectTemplate, readProjectFile, existingProjectByName } from './planner-excel-import.js?v=20261129-tarefas-equipes'
import { hasPanelEntry, clearPanelEntry } from './comissao-entrada.js?v=20261114-v1'

// O link isolado não abre o Planner: a entrada precisa ser iniciada no painel.
if (!hasPanelEntry('planner')) window.location.replace('comissao.html')
import {
  TEAM_METADATA_PREFIX,TEAM_ICON_PRESETS,DEFAULT_TEAM_NAMES,
  teamPresetFor,normalizedTeamName,parseTeamMetadata,teamMetadataTask,
  teamMetadataId,sanitizeTeamSvg,teamSvgUrl
} from './planner-team-icons.js?v=20261129-tarefas-equipes'
import { ganttLinkRoutes } from './planner-gantt-links.js?v=20261113-solid-links-v2'
import { renderGanttWorkspace, selectGanttPlanContext } from './planner-gantt-workspace.js?v=20261129-tarefas-equipes'
import { routineMigrationPlan } from './planner-routine-migration.js?v=20261113-unified-v1'
import {
  parsePlanCycleConfig,planCycleConfigRecord,planCycleConfigId,
  currentPlanCycle,nextPlanCycle,previousPlanCycle,cycleForPlanTask,planCycleLabel,
  assigneesForPlanCycle,planCycleWindow,taskPlanFamily,keepPlanFamilySource,planFamilyStopId,planFamilyStopRecord
} from './planner-plan-cycles.js?v=20261116-delete-scope-v1'
import { resolveGanttDependencies } from './planner-gantt-dependencies.js?v=20261113-recurring-links-v1'
import {
  taskRecurrence,setTaskRecurrence,recurrenceLabel,nextRecurrenceDate,
  rotationConfigId,parseRotationConfig,rotationConfigRecord,rotationAssigneesForDate,
  recurrenceDateAt,recurrenceCycleIndex
} from './planner-recurrence.js?v=20261113-plan-rotation-v1'
import { todayISO, addDays, formatDate, calendarCells, computeSummary, validateTask, isOverdue, taskProgress, generateWeeklyTasks } from './planner-core.js'
import { createTaskEditor } from './planner-task-editor.js?v=20261116-keep-v1'
import { taskCreationContext } from './planner-task-context.js'
import { BOARD_GROUPINGS, groupBoardTasks, moveBoardTask } from './planner-board.js?v=20261129-tarefas-equipes'
import { GoogleCalendarClient } from './planner-google.js'
import { setupPlannerWizards } from './planner-form-wizard.js?v=20261116-dates-together-v1'
import { publicCalendar, hasDirectGoogleAccess, parseCalendarSourceUrl, calendarWebUrl, summarizeCalendarEvents, diffCalendarEvents } from './planner-public.js?v=20261116-multi-source-ids-v1'
import { plannerPublicSources, readPlannerPublicSources, groupCalendarEvents } from './planner-multi-public.js?v=20261129-calendar-merge'
import { setupPlannerCalendarSources, mergeCalendarEventsEnabled } from './planner-calendar-sources-ui.js?v=20261129-calendar-merge'
import { selectedHomeImageMonth, setupHomeImageSettings } from './planner-home-image-settings.js?v=20261117-12meses-hd-v4'

const $ = id => document.getElementById(id)
const formWizards = setupPlannerWizards()
const labels = { todo: 'A fazer', doing: 'Em andamento', done: 'Concluída', low: 'Baixa', normal: 'Normal', high: 'Alta', urgent: 'Urgente' }
const teams = DEFAULT_TEAM_NAMES
let state = { plans: [], buckets: [], tasks: [], events: [], routines: [] }
let activity = []
let activityState = 'loading'
let activityError = ''
const pmPlanCycleSelected = new Map()
const planCycleConfig = planId => state.tasks.map(parsePlanCycleConfig).find(config => config?.planId === planId)
const pmPlanCycle = planId => {
  const config=planCycleConfig(planId)
  return config ? (pmPlanCycleSelected.get(planId) || currentPlanCycle(config,todayISO())) : ''
}
function pmPlanCycleTasks(planId,source=liveTasks()){
  const config=planCycleConfig(planId),cycle=pmPlanCycle(planId)
  return config ? source.filter(task=>task.planId===planId&&cycleForPlanTask(config,task)===cycle)
    :source.filter(task=>task.planId===planId)
}
function pmPlanCycleBar(plan){
  const config=planCycleConfig(plan.id)
  if(!config)return null
  const cycle=pmPlanCycle(plan.id),items=pmPlanCycleTasks(plan.id)
  const windowDates=planCycleWindow(config,plan,cycle)
  const finished=items.filter(task=>task.status==='done').length
  const box=node('section',{class:'pm-cycle-bar','aria-label':'Período do plano recorrente'})
  const heading=node('div',{class:'pm-cycle-heading'},[
    node('span',{class:'pm-cycle-kicker',text:'↻ PLANO RECORRENTE'}),
    node('strong',{text:plan.name}),
    node('small',{text:finished+' de '+items.length+' demandas concluídas neste ciclo'})
  ])
  const controls=node('div',{class:'pm-cycle-controls'})
  const setCycle=next=>{pmPlanCycleSelected.set(plan.id,next);render()}
  const older=button('‹',()=>setCycle(previousPlanCycle(config,cycle)),'pm-cycle-arrow')
  older.setAttribute('aria-label','Ver ciclo anterior')
  const label=node('strong',{class:'pm-cycle-date',text:config.unit==='week'&&windowDates ? formatDate(windowDates.start)+' – '+formatDate(windowDates.due) : formatDate(cycle)})
  const newer=button('›',()=>setCycle(nextPlanCycle(config,cycle)),'pm-cycle-arrow')
  newer.setAttribute('aria-label','Ver próximo ciclo')
  const latest=button('Ciclo atual',()=>{pmPlanCycleSelected.delete(plan.id);render()},'pm-cycle-today')
  controls.append(older,label,newer,latest)
  box.append(heading,controls)
  return box
}
let session = { status: 'checking' }
// Os planos organizam o trabalho; o calendário é uma referência opcional.
let currentView = 'home'
let eventsYear = Number(todayISO().slice(0, 4))
let calendarDate = todayISO()
let calendarMode = 'week'
let selectedCalendarDay = todayISO()
let calendarShowEvents = true
let calendarShowTasks = true
let boardGrouping = 'status'
let googleClient = null
let googleCalendars = []
const calendarSelection = new Set()
let draggedTask = ''
let draggedTaskGroup = ''
let importBusy = false
let pendingProjectImport = null
let projectImportBusy = false
let excelLibraryPromise = null
const integrationRange = { from: addDays(todayISO(), -30), to: addDays(todayISO(), 180) }
let authEpoch = 0
let calendarConfig = { calendarId: publicCalendar.id, sourceUrl: publicCalendar.sourceUrl, additionalSources: [], removedSourceIds: [] }
let calendarConfigRevision = 0
let plannerSourcePopup = null
function calendarSourcesSignature(config) {
  return JSON.stringify([config.calendarId,config.additionalSources,config.removedSourceIds])
}
let calendarConfigError = ''
function officialCalendarName() {
  // A fonte pode mudar enquanto a nova consulta está em andamento.
  // Não reutilize o nome da agenda anterior nesse intervalo.
  const matching=publicSnapshot?.calendarId===calendarConfig.calendarId?publicSnapshot:null
  const event=publicEvents.find(item=>item.sourceCalendarId===calendarConfig.calendarId&&item.calendarName)
  return String(matching?.calendarName||event?.calendarName||
    (calendarConfig.calendarId===publicCalendar.id?publicCalendar.name:calendarConfig.calendarId)).trim()
}
let publicSnapshot = null
let publicEvents = []
let calendarLoadError = ''
let calendarFetching = false
let calendarTimer = null
let calendarLastLoad = 0
let calendarUnread = []
let rotationEditorReady=false
let taskRepeatWeekdayChanged=false
let migratingRoutines=false
let rotationGroupsByPerson=new Map()
const taskEditor = createTaskEditor({
  assigneesRoot: $('task-assignees-editor'),
  checklistRoot: $('task-checklist-editor'),
  dependencyRoot: $('task-dependencies-editor'),
  onAssigneesChange:()=>{
    if(rotationEditorReady)updateRotationEditor()
  }
})
rotationEditorReady=true

function node(tag, attrs = {}, children = []) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue
    if (key === 'class') element.className = value
    else if (key === 'text') element.textContent = value
    else if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value)
    else if (key in element && !key.startsWith('aria-') && !key.startsWith('data-')) element[key] = value
    else element.setAttribute(key, value)
  }
  for (const child of [children].flat(Infinity)) if (child !== null && child !== undefined) element.append(child instanceof Node ? child : document.createTextNode(String(child)))
  return element
}
const button = (text, handler, cls = 'button') => node('button', { type: 'button', class: cls, text, onClick: handler })
const activePlans = () => state.plans.filter(plan => !plan.deleted)
const planName = id => state.plans.find(plan => plan.id === id)?.name || 'Plano'
const bucketName = id => state.buckets.find(bucket => bucket.id === id)?.name || 'Sem bucket'
function bucketStatus(name = '') {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  return { 'a fazer': 'todo', 'em andamento': 'doing', 'concluido': 'done' }[normalized] || null
}
function standardBucket(planId, status) {
  return state.buckets.find(bucket => !bucket.deleted && bucket.planId === planId && bucketStatus(bucket.name) === status)
}
function liveTasks() {
  const visible = state.tasks.filter(task => !task.deleted && activePlans().some(plan => plan.id === task.planId))
  if (!publicSnapshot) return visible
  const events = new Map(liveEvents().map(event => [event.id, event]))
  return visible.map(task => {
    if (task.dateMode !== 'event' || !/^[0-9a-f]{64}$/.test(task.eventId || '')) return task
    const linked = events.get(task.eventId)
    if (!linked || linked.status === 'cancelled') return { ...task, reviewRequired: true, reviewReason: 'O evento oficial foi removido da agenda. Confira esta demanda.' }
    const expected = addDays(linked.startDate, Number(task.dueOffsetDays || 0))
    return expected !== task.dueDate
      ? { ...task, reviewRequired: true, reviewReason: 'O evento oficial mudou de data. Confira o prazo desta demanda.' }
      : task
  })
}
function liveEvents() {
  const linked = new Set(state.tasks.filter(task => !task.deleted).map(task => task.eventId).filter(Boolean))
  const configuredIds = new Set(plannerPublicSources(calendarConfig).map(source => source.calendarId))
  const publicIds = new Set(publicEvents.map(event => event.id))
  const isOfficial = event => event.sourceKey?.startsWith('public-ical:')
    || event.sourceKey?.startsWith('public-ipb:')
  const items = state.events.filter(event => {
    if (event.deleted) return false
    if (!isOfficial(event)) return true
    // Se a fonte foi removida, os vínculos antigos com demandas são preservados.
    if (!configuredIds.has(event.sourceCalendarId)) return linked.has(event.id)
    return !publicSnapshot || linked.has(event.id) || publicIds.has(event.id)
  })
  const mapped = new Map(items.map(event => [event.id, event]))
  if (publicSnapshot) {
    const loadedIds = new Set(publicSnapshot.loadedCalendarIds || [calendarConfig.calendarId])
    const hiddenIds = new Set(state.events.filter(stored => stored.deleted).map(stored => stored.id))
    for (const event of publicEvents) {
      if (hiddenIds.has(event.id)) continue
      mapped.set(event.id, { ...(mapped.get(event.id) || {}), ...event })
    }
    for (const event of items) {
      if (isOfficial(event) && loadedIds.has(event.sourceCalendarId)
        && !publicIds.has(event.id) && linked.has(event.id)) {
        mapped.set(event.id, { ...event, status: 'cancelled' })
      }
    }
  }
  return [...mapped.values()]
}
function displayCalendarEvents(events) {
  return groupCalendarEvents(events, mergeCalendarEventsEnabled())
}
const byId = (kind, id) => state[kind].find(item => item.id === id)
const newId = () => crypto.randomUUID()
const value = id => $(id).value.trim()

let taskUpdateToastTimer = null
function notice(message, error = false) {
  const generalNotice = $('notice')
  if (!error && ['Demanda atualizada.', 'Plano salvo.'].includes(message)) {
    // A confirmação de edição não ocupa espaço permanente no conteúdo.
    generalNotice.hidden = true
    generalNotice.textContent = ''
    generalNotice.classList.remove('error')
    let toast = document.getElementById('pm-task-update-toast')
    if (!toast) {
      toast = document.createElement('div')
      toast.id = 'pm-task-update-toast'
      toast.className = 'pm-task-update-toast'
      toast.setAttribute('role', 'status')
      toast.setAttribute('aria-live', 'polite')
      document.body.append(toast)
    }
    clearTimeout(taskUpdateToastTimer)
    toast.textContent = message
    toast.hidden = false
    taskUpdateToastTimer = setTimeout(() => {
      toast.hidden = true
      taskUpdateToastTimer = null
    }, 3500)
    return
  }
  const toast = document.getElementById('pm-task-update-toast')
  if (toast) toast.hidden = true
  clearTimeout(taskUpdateToastTimer)
  taskUpdateToastTimer = null
  generalNotice.textContent = message
  generalNotice.hidden = !message
  generalNotice.classList.toggle('error', error)
}
function reportError(error) {
  notice(error?.code === 'permission-denied'
    ? 'O acesso aos dados foi negado. A coordenação precisa conferir as regras do Planner no Firebase.'
    : error?.message || 'Não foi possível concluir. Tente novamente.', true)
}
async function action(work, success = '') {
  $('save-status').textContent = 'Salvando…'
  try {
    const result = await work()
    $('save-status').textContent = 'Salvo'
    if (success) notice(success)
    return result
  } catch (error) {
    $('save-status').textContent = 'Não foi salvo'
    reportError(error)
    throw error
  }
}
function save(kind,item,options={}){
  return store.save(kind,item,{
    ...(item.version===undefined?{}:{expectedVersion:item.version}),...options
  })
}
function selectedPlan() { return value('plan-filter') }
function setOptions(select, items, current = select.value, first = null) {
  const options = first ? [node('option', { value: first[0], text: first[1] })] : []
  select.replaceChildren(...options, ...items.map(item => node('option', { value: item[0], text: item[1] })))
  select.value = [...select.options].some(option => option.value === current) ? current : first ? first[0] : items[0]?.[0] || ''
}
function refreshFilters() {
  $('team-suggestions').replaceChildren(...plannerTeamNames().map(team=>node('option',{value:team})))
  setOptions($('plan-filter'), activePlans().map(plan => [plan.id, plan.name]), $('plan-filter').value, ['', 'Todos os planos'])
  setOptions($('team-filter'), plannerTeamNames().map(team => [team, team]), $('team-filter').value, ['', 'Todas as equipes'])
  setOptions($('event-filter'), [['__independent__', 'Sem evento vinculado'], ...liveEvents().sort((a, b) => a.startDate.localeCompare(b.startDate)).map(event => [event.id, event.title + ' · ' + formatDate(event.startDate)])], $('event-filter').value, ['', 'Todas as demandas'])
  const people = new Map()
  for (const task of liveTasks()) for (const person of task.assignees || []) people.set(person.email || person.name, person.name || person.email)
  setOptions($('assignee-filter'), [['__mine__', 'Minhas tarefas'], ...[...people].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))], $('assignee-filter').value, ['', 'Todos os responsáveis'])
}
function visibleTasks({ ignorePlan = false } = {}) {
  const query = value('search-filter').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const person = value('assignee-filter')
  const eventTitles = new Map(liveEvents().map(event => [event.id, event.title]))
  return liveTasks().filter(task =>
    (ignorePlan || !selectedPlan() || task.planId === selectedPlan()) &&
    // O plano recorrente trabalha por ciclos; o calendário geral e Gantt
    // mantêm todas as datas navegáveis.
    (!planCycleConfig(task.planId) || currentView==='calendar-all' ||
      currentView==='gantt' || currentView==='events' ||
      (currentView==='calendar'&&!selectedPlan()) ||
      cycleForPlanTask(planCycleConfig(task.planId),task)===
        (selectedPlan()===task.planId?pmPlanCycle(task.planId):
          currentPlanCycle(planCycleConfig(task.planId),todayISO()))) &&
    (!value('team-filter') || task.team === value('team-filter')) &&
    (!value('status-filter') || task.status === value('status-filter')) &&
    (!value('event-filter') || (value('event-filter') === '__independent__' ? !task.eventId : task.eventId === value('event-filter'))) &&
    (!person || (task.assignees || []).some(assignee => person === '__mine__' ? assignee.email?.toLowerCase() === session.email : (assignee.email || assignee.name) === person)) &&
    (!query || [task.title, task.description, task.team, planName(task.planId), eventTitles.get(task.eventId) || '', ...(task.assignees || []).map(person => person.name || person.email)].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query))
  ).sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.title.localeCompare(b.title, 'pt-BR'))
}
function requirePlan() {
  if (activePlans().length) return true
  notice('Crie um plano para organizar suas primeiras demandas.')
  openPlan()
  return false
}

function parseAssignees(text) {
  const seen = new Set()
  return text.split(/\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(/^(.*?)\s*<([^<>]+)>$/)
    const email = (match ? match[2] : line.includes('@') ? line : '').trim().toLowerCase()
    const name = (match ? match[1] : line.includes('@') ? line.split('@')[0] : line).trim()
    if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw new Error('Confira o e-mail de um dos responsáveis.')
    if (name.length > 120 || email.length > 254) throw new Error('O nome ou e-mail do responsável é muito longo.')
    return { name: name || email, email }
  }).filter(person => {
    const key = person.email || person.name.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
const assigneeText = list => (list || []).map(person => person.email ? (person.name || person.email) + ' <' + person.email + '>' : person.name).join('\n')
function confirmAction(title, message) {
  const dialog = $('confirm-dialog')
  $('confirm-title').textContent = title
  $('confirm-message').textContent = message
  dialog.returnValue = ''
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true })
    dialog.showModal()
  })
}
$('confirm-cancel').addEventListener('click', () => $('confirm-dialog').close('cancel'))
$('confirm-accept').addEventListener('click', () => $('confirm-dialog').close('confirm'))
document.querySelectorAll('[data-close-dialog]').forEach(control => control.addEventListener('click', () => $(control.dataset.closeDialog).close()))
document.querySelectorAll('.editor-dialog').forEach(dialog => dialog.addEventListener('close', () => {
  if (session.status === 'authorized') $('new-task-button').focus({ preventScroll: true })
}))

function taskCard(task) {
  const card = node('article', { class: 'task-card' + (task.status === 'done' ? ' done' : '') + (isOverdue(task, todayISO()) ? ' overdue' : ''), draggable: true, 'data-task-id': task.id })
  const title = button(task.title, () => openTask(task), 'task-title')
  const toggle = node('input', { type: 'checkbox', checked: task.status === 'done', 'aria-label': 'Concluir ' + task.title,
    onChange: async event => {
      try {
        const status = event.target.checked ? 'done' : 'todo'
        const bucket = standardBucket(task.planId, status)
        await action(() => save('tasks', { ...task, status, bucketId: bucket?.id || task.bucketId }))
      }
      catch { event.target.checked = task.status === 'done' }
    } })
  if (task.eventId) {
    const linkedTitle = liveEvents().find(item => item.id === task.eventId)?.title || 'Evento vinculado'
    card.append(node('span', { class: 'task-event-tag', title: linkedTitle, text: '▧ ' + linkedTitle }))
  }
  card.append(node('div', { class: 'task-heading' }, [toggle, title]))
  if (!selectedPlan() && currentView !== 'board') card.append(node('span', { class: 'task-label', text: planName(task.planId) }))
  const meta = node('div', { class: 'task-meta' })
  if (task.dueDate) meta.append(node('span', { class: 'task-due' + (isOverdue(task, todayISO()) ? ' is-late' : ''), text: '◷ ' + formatDate(task.dueDate) }))
  if (taskRecurrence(task)) meta.append(node('span', { class: 'task-repeat-badge', text: '↻ ' + recurrenceLabel(task) }))
  if (['high', 'urgent'].includes(task.priority)) meta.append(node('span', { class: 'priority priority-' + task.priority, text: labels[task.priority] }))
  if (task.team) meta.append(node('span', { class: 'task-team-chip', text: task.team }))
  if (task.checklist?.length) meta.append(node('span', { class: 'task-checklist-count', text: '☑ ' + task.checklist.filter(item => item.done).length + '/' + task.checklist.length, title: 'Etapas concluídas' }))
  if (task.assignees?.length) {
    const assignees = node('span', { class: 'task-assignee-avatars', 'aria-label': 'Responsáveis: ' + task.assignees.map(person => person.name || person.email).join(', ') })
    for (const person of task.assignees.slice(0, 3)) assignees.append(node('span', { class: 'task-avatar', title: person.name || person.email || 'Responsável', text: (person.name || person.email || '?').trim().slice(0, 1).toUpperCase() }))
    if (task.assignees.length > 3) assignees.append(node('span', { class: 'task-avatar task-avatar-more', text: '+' + (task.assignees.length - 3) }))
    meta.append(assignees)
  }
  if (meta.childNodes.length) card.append(meta)
  if (task.reviewRequired) card.append(node('span', { class: 'badge review-badge', title: task.reviewReason || '', text: 'Revisar prazo' }))
  const unmet = (task.dependencyIds || []).filter(id => byId('tasks', id)?.status !== 'done')
  if (unmet.length) card.append(node('span', { class: 'badge', text: unmet.length + ' dependência(s) pendente(s)' }))
  card.addEventListener('dragstart', event => { draggedTask = task.id; event.dataTransfer.setData('text/plain', task.id); event.dataTransfer.effectAllowed = 'move' })
  card.addEventListener('dragend', () => { draggedTask = '' })
  return card
}
function viewActions() {
  const toolbar = node('div', { class: 'view-actions' })
  if (currentView === 'board' && activePlans().length > 1 && !selectedPlan()) {
    const select = node('select', { 'aria-label': 'Plano exibido no quadro', onChange: event => { $('plan-filter').value = event.target.value; render() } },
      activePlans().map((plan, i) => node('option', { value: plan.id, text: plan.name, selected: i === 0 })))
    toolbar.append(node('label', { class: 'board-plan-choice' }, ['Plano ', select]))
  }
  if (selectedPlan()) toolbar.append(button('Editar plano e colunas', () => openPlan(byId('plans', selectedPlan())), 'button button-small'))
  return toolbar
}
function quickAddTask(column, planId, bucketId, status) {
  const form = node('form', { class: 'quick-task-form', onSubmit: async event => {
    event.preventDefault()
    const title = input.value.trim()
    if (!title) return input.focus()
    const candidate = { id: newId(), title, planId, bucketId, status, priority: 'normal', team: '', description: '', assignees: [], startDate: '', dueDate: '', checklist: [], dependencyIds: [], eventId: '', dateMode: 'manual', dueOffsetDays: null }
    const errors = validateTask(candidate, state.tasks)
    if (errors.length) return notice(errors.join(' '), true)
    submit.disabled = true
    try { await action(() => save('tasks', candidate), 'Demanda criada. Abra o cartão para completar os detalhes.'); render() }
    catch { submit.disabled = false }
  } })
  const input = node('input', { type: 'text', required: true, maxLength: 160, placeholder: 'Nome da demanda', 'aria-label': 'Nome da nova demanda' })
  const submit = node('button', { type: 'submit', class: 'button button-primary button-small', text: 'Adicionar' })
  form.append(input, node('div', { class: 'quick-task-actions' }, [submit, button('Cancelar', () => form.replaceWith(addButton), 'button button-small button-quiet')]))
  const addButton = button('+ Adicionar demanda', () => { addButton.replaceWith(form); input.focus() }, 'button button-small quick-add-button')
  column.append(addButton)
}
function renderBoard(content, tasks) {
  const plan = activePlans().find(item => item.id === selectedPlan()) || activePlans()[0]
  if (!plan) return content.append(empty('Crie um plano para organizar demandas no quadro.'))
  const buckets = state.buckets.filter(bucket => bucket.planId === plan.id && !bucket.deleted).sort((a, b) => a.order - b.order)
  const groupChoices = [['status', 'Andamento'], ['bucket', 'Etapas do plano']]
  const groupSelect = node('select', { 'aria-label': 'Agrupar quadro por', onChange: event => { boardGrouping = event.target.value; render() } }, groupChoices.map(([key, title]) => node('option', { value: key, text: title, selected: boardGrouping === key })))
  const actions = viewActions()
  actions.append(node('label', { class: 'board-group-choice' }, ['Agrupar por ', groupSelect]))
  const planTasks = tasks.filter(task => task.planId === plan.id)
  const statusGroups = [{ id: 'todo', name: 'A fazer' }, { id: 'doing', name: 'Em andamento' }, { id: 'done', name: 'Concluído' }]
  const groups = boardGrouping === 'status' ? statusGroups : [...buckets]
  if (boardGrouping === 'bucket' && (planTasks.some(task => !buckets.some(bucket => bucket.id === task.bucketId)) || !groups.length)) groups.push({ id: '', name: 'Outras demandas' })
  const grid = node('div', { class: 'board-grid' + (boardGrouping === 'status' ? ' board-by-status' : '') })
  for (const group of groups) {
    const entries = planTasks.filter(task => boardGrouping === 'status' ? task.status === group.id : (group.id ? task.bucketId === group.id : !buckets.some(item => item.id === task.bucketId)))
    const status = boardGrouping === 'status' ? group.id : (bucketStatus(group.name) || 'todo')
    const bucketId = boardGrouping === 'status' ? (standardBucket(plan.id, group.id)?.id || '') : group.id
    const column = node('section', { class: 'bucket-column bucket-' + status, 'data-bucket-id': bucketId, 'aria-label': group.name })
    column.append(node('div', { class: 'bucket-heading' }, [node('h3', { text: group.name }), node('span', { class: 'badge', text: entries.length })]))
    column.append(...entries.map(taskCard))
    quickAddTask(column, plan.id, bucketId, status)
    column.addEventListener('dragover', event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; column.classList.add('drag-over') })
    column.addEventListener('dragleave', event => { if (!column.contains(event.relatedTarget)) column.classList.remove('drag-over') })
    column.addEventListener('drop', async event => {
      event.preventDefault()
      column.classList.remove('drag-over')
      const task = byId('tasks', event.dataTransfer.getData('text/plain') || draggedTask)
      if (!task) return
      if (task.planId !== plan.id) return notice('Para mover entre planos, abra a demanda e altere o plano.')
      const targetBucket = boardGrouping === 'status' && !bucketId ? task.bucketId : bucketId
      try { await action(() => save('tasks', { ...task, bucketId: targetBucket, status: boardGrouping === 'status' ? status : bucketStatus(group.name) || task.status })) } catch {}
    })
    grid.append(column)
  }
  content.append(actions, grid)
  if (!planTasks.length) content.append(node('p', { class: 'board-empty-hint', text: 'Você ainda não tem demandas neste plano. Adicione a primeira diretamente no quadro.' }))
}
function renderList(content, tasks) {
  const table = node('table', { class: 'data-table' })
  table.append(node('thead', {}, node('tr', {}, ['Demanda', selectedPlan() ? 'Coluna' : 'Plano / Coluna', 'Responsáveis', 'Equipe', 'Prazo', 'Andamento'].map(text => node('th', { scope: 'col', text })))))
  table.append(node('tbody', {}, tasks.map(task => node('tr', {}, [
    node('td', {}, button(task.title, () => openTask(task), 'task-title')),
    node('td', { text: selectedPlan() ? bucketName(task.bucketId) : planName(task.planId) + ' / ' + bucketName(task.bucketId) }),
    node('td', { text: task.assignees?.map(person => person.name || person.email).join(', ') || 'Sem responsável' }),
    node('td', { text: task.team || '—' }),
    node('td', { class: isOverdue(task, todayISO()) ? 'overdue' : '', text: formatDate(task.dueDate) }),
    node('td', {}, node('span', { class: 'status-pill status-' + task.status, text: labels[task.status] }))
  ]))))
  content.append(viewActions(), node('div', { class: 'table-wrap' }, table))
  if (!tasks.length) content.append(empty('Nenhuma demanda encontrada.'))
}
function empty(text) { return node('div', { class: 'empty-state', text }) }
function dayDiff(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000) }
function calendarDates() {
  if (calendarMode === 'month') return calendarCells(calendarDate.slice(0, 7))
  const day = new Date(calendarDate + 'T12:00:00Z').getUTCDay()
  const monday = addDays(calendarDate, -((day + 6) % 7))
  return Array.from({ length: 7 }, (_, index) => addDays(monday, index))
}
function renderWeeklyCalendar(content, header, datedTasks, datedEvents, tasks, globalCalendar) {
  const dates = calendarDates()
  const sunday = dates[6]
  const weekTasks = dates.flatMap(date => datedTasks.get(date) || [])
  const weekEvents = dates.flatMap(date => datedEvents.get(date) || [])
  const done = weekTasks.filter(task => task.status === 'done').length
  const summary = node('div', { class: 'week-summary', 'aria-label': 'Resumo da semana' }, [
    node('div', { class: 'week-summary-intro' }, [
      node('strong', { text: 'Preparação para domingo' }),
      node('span', { text: 'Domingo, ' + formatDate(sunday) })
    ]),
    node('div', { class: 'week-summary-stats' }, [
      node('span', { text: weekTasks.length + ' demanda(s) · ' + done + ' concluída(s)' }),
      node('span', { text: weekEvents.length + ' evento(s) oficial(is)' })
    ])
  ])
  function dayCard(date, spotlight = false) {
    const index = dates.indexOf(date)
    const name = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'][index]
    const dayTasks = datedTasks.get(date) || []
    const dayEvents = datedEvents.get(date) || []
    const card = node('section', {
      class: 'week-day-card' + (spotlight ? ' week-sunday' : '') + (date === todayISO() ? ' week-today' : ''),
      'aria-label': name + ', ' + formatDate(date)
    })
    const head = node('div', { class: 'week-day-head' }, [
      node('div', {}, [
        node('span', { class: 'week-day-name', text: name }),
        node('strong', { class: 'week-day-date', text: formatDate(date) })
      ]),
      node('span', { class: 'week-day-count', text: dayTasks.length + ' demanda(s)' })
    ])
    card.append(head)
    if (spotlight) card.append(node('p', { class: 'week-sunday-description', text: 'Eventos e entregas do domingo em um só lugar.' }))
    const entries = node('div', { class: 'week-day-entries' })
    for (const event of dayEvents) {
      const entry = button(event.title, () => openEvent(event), 'week-event-item')
      entry.prepend(node('span', { class: 'week-entry-kind', text: 'Evento' }))
      entry.append(node('small', { text: eventDateLabel(event) }))
      entries.append(entry)
    }
    for (const task of dayTasks) {
      const entry = button(task.title, () => openTask(task), 'week-task-item' + (task.status === 'done' ? ' completed' : '') + (isOverdue(task, todayISO()) ? ' overdue' : ''))
      entry.prepend(node('span', { class: 'week-entry-kind', text: task.status === 'done' ? 'Concluída' : 'Demanda' }))
      entry.append(node('small', { text: globalCalendar ? planName(task.planId) : (task.team || labels[task.status]) }))
      entries.append(entry)
    }
    if (!dayTasks.length && !dayEvents.length) entries.append(node('p', { class: 'week-day-empty', text: spotlight ? 'Nenhum evento ou prazo registrado para domingo.' : 'Sem eventos ou entregas neste dia.' }))
    card.append(entries)
    card.append(button('+ Nova demanda', () => { if (requirePlan()) openTask(null, { dueDate: date }) }, 'week-add-task'))
    return card
  }
  const workdays = node('div', { class: 'week-workdays' })
  for (const date of dates.slice(0, 6)) workdays.append(dayCard(date))
  const layout = node('div', { class: 'week-layout' })
  layout.append(workdays, dayCard(sunday, true))
  content.append(header, summary, layout)
  const undated = (globalCalendar && !calendarShowTasks ? [] : tasks).filter(task => !task.dueDate && !task.startDate)
  if (undated.length) {
    content.append(node('div', { class: 'week-undated' }, [
      node('h3', { text: 'Demandas sem prazo definido' }),
      node('p', { text: undated.length + ' demanda(s) sem data. Defina os prazos para que apareçam nas semanas correspondentes.' }),
      button('Ver demandas', () => changeView('list'), 'button button-small')
    ]))
  }
}
function renderCalendar(content, tasks) {
  const globalCalendar = currentView === 'calendar-all'
  const header = node('div', { class: 'calendar-toolbar' })
  const heading = node('div', { class: 'calendar-toolbar-title' })
  const navigate = direction => {
    if (calendarMode === 'week') calendarDate = addDays(calendarDate, direction * 7)
    else {
      const date = new Date(calendarDate.slice(0, 7) + '-01T12:00:00Z')
      date.setUTCMonth(date.getUTCMonth() + direction)
      calendarDate = date.toISOString().slice(0, 10)
    }
    selectedCalendarDay = calendarDate
    render()
  }
  const title = calendarMode === 'week'
    ? 'Semana de ' + formatDate(calendarDates()[0]) + ' a ' + formatDate(calendarDates()[6])
    : new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(calendarDate + 'T12:00:00Z'))
  heading.append(node('strong', { text: title }), node('span', { text: globalCalendar ? 'Demandas e referências de ' + officialCalendarName() : 'Prazos das demandas deste plano' }))
  const mode = node('select', { 'aria-label': 'Período do calendário', onChange: event => { calendarMode = event.target.value; selectedCalendarDay = calendarDate; render() } }, [
    node('option', { value: 'week', text: 'Semana', selected: calendarMode === 'week' }),
    node('option', { value: 'month', text: 'Mês', selected: calendarMode === 'month' })
  ])
  const controls = node('div', { class: 'calendar-controls' })
  controls.append(button('‹', () => navigate(-1), 'calendar-arrow'), button('›', () => navigate(1), 'calendar-arrow'), button('Hoje', () => { calendarDate = todayISO(); selectedCalendarDay = calendarDate; render() }, 'button button-small'), mode)
  if (globalCalendar) {
    const taskToggle = button(calendarShowTasks ? '✓ Demandas' : 'Demandas', () => { calendarShowTasks = !calendarShowTasks; render() }, 'button button-small calendar-task-toggle')
    taskToggle.setAttribute('aria-pressed', String(calendarShowTasks))
    const eventToggle = button(calendarShowEvents ? '✓ Eventos da igreja' : 'Eventos da igreja', () => { calendarShowEvents = !calendarShowEvents; render() }, 'button button-small calendar-event-toggle')
    eventToggle.setAttribute('aria-pressed', String(calendarShowEvents))
    controls.append(taskToggle, eventToggle)
  }
  header.append(heading, controls)
  const grid = node('div', { class: 'calendar-grid' })
  grid.append(...['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(text => node('div', { class: 'calendar-weekday', text })))
  const datedTasks = new Map()
  for (const task of globalCalendar && !calendarShowTasks ? [] : tasks) {
    const date = task.dueDate || task.startDate
    if (!date) continue
    if (!datedTasks.has(date)) datedTasks.set(date, [])
    datedTasks.get(date).push(task)
  }
  const datedEvents = new Map()
  if (globalCalendar && calendarShowEvents) for (const event of displayCalendarEvents(liveEvents().filter(item => item.startDate && item.status !== 'cancelled'))) {
    if (!datedEvents.has(event.startDate)) datedEvents.set(event.startDate, [])
    datedEvents.get(event.startDate).push(event)
  }
  if (calendarMode === 'week') return renderWeeklyCalendar(content, header, datedTasks, datedEvents, tasks, globalCalendar)
  for (const date of calendarDates()) {
    const dayTasks = datedTasks.get(date) || []
    const dayEvents = datedEvents.get(date) || []
    const day = node('section', { class: 'calendar-day' + (date.slice(0, 7) !== calendarDate.slice(0, 7) ? ' other-month' : '') + (date === todayISO() ? ' today' : '') + (new Date(date + 'T12:00:00Z').getUTCDay() === 0 ? ' sunday' : '') + (date === selectedCalendarDay ? ' selected' : ''), 'aria-label': formatDate(date), 'data-calendar-date': date })
    const dayButton = button(String(Number(date.slice(-2))), () => { selectedCalendarDay = date; render() }, 'calendar-date')
    dayButton.setAttribute('aria-label', 'Ver compromissos de ' + formatDate(date))
    dayButton.setAttribute('aria-pressed', String(date === selectedCalendarDay))
    day.append(dayButton)
    const counts = node('span', { class: 'calendar-day-count', 'aria-hidden': 'true' })
    if (dayTasks.length) counts.append(node('span', { class: 'calendar-count-tasks', title: dayTasks.length + ' demandas' }))
    if (dayEvents.length) counts.append(node('span', { class: 'calendar-count-events', title: dayEvents.length + ' eventos' }))
    day.append(counts)
    for (const task of dayTasks.slice(0, 3)) {
      const entry = button(task.title, () => openTask(task), 'calendar-task' + (task.status === 'done' ? ' completed' : ''))
      entry.draggable = true
      entry.addEventListener('dragstart', event => { draggedTask = task.id; event.dataTransfer.setData('text/plain', task.id) })
      day.append(entry)
    }
    for (const event of dayEvents.slice(0, Math.max(0, 4 - Math.min(3, dayTasks.length)))) day.append(button(event.title, () => openEvent(event), 'calendar-source-event'))
    const rest = dayTasks.length + dayEvents.length - Math.min(3, dayTasks.length) - Math.min(dayEvents.length, Math.max(0, 4 - Math.min(3, dayTasks.length)))
    if (rest > 0) day.append(button('+' + rest + ' outros', () => { selectedCalendarDay = date; render() }, 'calendar-more'))
    day.addEventListener('dragover', event => event.preventDefault())
    day.addEventListener('drop', async event => {
      event.preventDefault()
      const task = byId('tasks', event.dataTransfer.getData('text/plain') || draggedTask)
      if (!task) return
      const anchor = task.dueDate || task.startDate
      const delta = anchor ? dayDiff(anchor, date) : 0
      const candidate = { ...task, dueDate: date, startDate: task.startDate ? addDays(task.startDate, delta) : date, dateMode: 'manual' }
      const errors = validateTask(candidate, state.tasks)
      if (errors.length) return notice(errors.join(' '), true)
      try { await action(() => save('tasks', candidate), 'Prazo atualizado.') } catch {}
    })
    grid.append(day)
  }
  const dayTasks = datedTasks.get(selectedCalendarDay) || []
  const dayEvents = datedEvents.get(selectedCalendarDay) || []
  const dayDetails = node('section', { class: 'calendar-day-details', 'aria-label': 'Compromissos do dia selecionado' })
  const detailsHeader = node('div', { class: 'calendar-day-details-head' }, [
    node('div', {}, [node('h3', { text: new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(selectedCalendarDay + 'T12:00:00Z')) }), node('p', { class: 'muted', text: dayTasks.length + ' demanda(s)' + (globalCalendar ? ' · ' + dayEvents.length + ' evento(s)' : '') })]),
    button('+ Demanda neste dia', () => { if (requirePlan()) openTask(null, { dueDate: selectedCalendarDay }) }, 'button button-small button-primary')
  ])
  dayDetails.append(detailsHeader)
  if (!dayTasks.length && !dayEvents.length) dayDetails.append(node('p', { class: 'calendar-day-details-empty', text: 'Nenhuma demanda ou evento para este dia.' }))
  else {
    for (const task of dayTasks) dayDetails.append(node('div', { class: 'calendar-detail-row' }, [node('span', { class: 'calendar-detail-dot task-dot' }), button(task.title, () => openTask(task), 'task-title'), node('small', { text: planName(task.planId) })]))
    for (const event of dayEvents) dayDetails.append(node('div', { class: 'calendar-detail-row' }, [node('span', { class: 'calendar-detail-dot event-dot' }), button(event.title, () => openEvent(event), 'task-title'), node('small', { text: event.calendarName || officialCalendarName() })]))
  }
  content.append(header, node('div', { class: 'calendar-wrap' }, grid), dayDetails)
  const undated = (globalCalendar && !calendarShowTasks ? [] : tasks).filter(task => !task.dueDate && !task.startDate)
  if (undated.length) content.append(node('h3', { text: 'Demandas sem data' }), node('div', { class: 'undated-tasks' }, undated.map(taskCard)))
}
function renderGantt(content, tasks) {
  const dated = tasks.filter(task => task.startDate || task.dueDate)
  content.append(viewActions(), node('p', { class: 'muted', text: 'Cronograma por início e término. Abra uma demanda para ajustar datas ou dependências. Tarefas bloqueadas mantêm seu prazo até revisão.' }))
  if (!dated.length) return content.append(empty('Defina início ou prazo nas demandas para montar o cronograma.'))
  const dates = dated.flatMap(task => [task.startDate, task.dueDate]).filter(Boolean).sort()
  const start = dates[0]
  const end = dates[dates.length - 1]
  const days = Math.min(730, dayDiff(start, end) + 1)
  const wrap = node('div', { class: 'gantt-wrap', style: '--days:' + days })
  const ticks = node('div', { class: 'gantt-timeline gantt-header', style: '--days:' + days })
  for (let index = 0; index < days; index += days > 90 ? 14 : 7) ticks.append(node('span', { class: 'gantt-tick', style: 'grid-column:' + (index + 1), text: formatDate(addDays(start, index)).slice(0, 5) }))
  wrap.append(node('div', { class: 'gantt-row' }, [node('strong', { class: 'gantt-label', text: 'Demanda' }), ticks]))
  for (const task of dated) {
    const first = dayDiff(start, task.startDate || task.dueDate)
    const last = Math.min(days, dayDiff(start, task.dueDate || task.startDate) + 1)
    const dependencies = (task.dependencyIds || []).map(id => byId('tasks', id)).filter(Boolean)
    const label = node('div', { class: 'gantt-label' }, [button(task.title, () => openTask(task), 'task-title'), node('small', { class: 'muted', text: dependencies.length ? 'Após: ' + dependencies.map(item => item.title).join(', ') : task.team || '' })])
    const line = node('div', { class: 'gantt-timeline', style: '--days:' + days })
    if (first < days) line.append(button(formatDate(task.startDate || task.dueDate) + ' – ' + formatDate(task.dueDate || task.startDate), () => openTask(task), 'gantt-bar status-' + task.status))
    if (line.firstChild) { line.firstChild.style.gridColumn = (first + 1) + ' / ' + Math.max(first + 2, last + 1); line.firstChild.title = task.title }
    wrap.append(node('div', { class: 'gantt-row' }, [label, line]))
  }
  content.append(wrap)
  if (dayDiff(start, end) >= 730) content.append(node('p', { class: 'muted', text: 'Exibindo os primeiros dois anos. Use o filtro de plano para detalhar períodos menores.' }))
  const undated = tasks.filter(task => !task.startDate && !task.dueDate)
  if (undated.length) content.append(node('p', { class: 'muted', text: undated.length + ' demanda(s) sem datas ainda não aparecem no cronograma.' }))
}
function renderSummary(content, tasks) {
  const summary = computeSummary(tasks, todayISO())
  const stats = [['Demandas', summary.total], ['Em andamento', summary.doing], ['Concluídas', summary.done], ['Atrasadas', summary.overdue], ['Próximos 7 dias', summary.dueSoon], ['Sem responsável', summary.unassigned]]
  content.append(node('div', { class: 'summary-grid' }, stats.map(([title, count]) => node('article', { class: 'stat-card' }, [node('span', { text: title }), node('strong', { text: count })]))))
  const groups = [['Andamento', [['A fazer', summary.todo], ['Em andamento', summary.doing], ['Concluídas', summary.done]]], ['Equipes', Object.entries(summary.byTeam || {}).map(([name, data]) => [name, data.total])], ['Prioridades', Object.entries(summary.byPriority || {}).map(([name, count]) => [labels[name], count])]]
  const workload = new Map()
  for (const task of tasks.filter(task => task.status !== 'done')) for (const person of task.assignees || []) {
    const key = person.email || person.name.toLowerCase()
    const entry = workload.get(key) || { label: person.email ? person.name + ' (' + person.email + ')' : person.name, count: 0 }
    entry.count++
    workload.set(key, entry)
  }
  groups.push(['Demandas pendentes por responsável', [...workload.values()].map(entry => [entry.label, entry.count])])
  for (const [title, rows] of groups) {
    const section = node('section', { class: 'integration-card' }, node('h3', { text: title }))
    const maximum = Math.max(1, ...rows.map(row => row[1]))
    for (const [name, count] of rows) section.append(node('div', { class: 'chart-row' }, [node('span', { text: name }), node('div', { class: 'chart-track' }, node('div', { class: 'chart-fill', style: 'width:' + (count / maximum * 100) + '%' })), node('strong', { text: count })]))
    if (!rows.length) section.append(node('p', { class: 'muted', text: 'Nenhuma demanda para este grupo.' }))
    content.append(section)
  }
}

function eventDateLabel(event) {
  if (event.allDay || !event.startAt) return 'Dia inteiro'
  const date = new Date(event.startAt)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(date)
    : 'Horário na agenda oficial'
}

function openPlanBoard(planId) {
  clearTaskFilters()
  $('plan-filter').value = planId
  changeView('board', { preserveFilters: true })
}


// O Excel só é carregado quando alguém usa uma das duas ações.
function plannerExcelLibrary() {
  if (window.XLSX) return Promise.resolve(window.XLSX)
  if (!excelLibraryPromise) excelLibraryPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js'
    script.async = true
    script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error('Não foi possível abrir o suporte a arquivos Excel.'))
    script.onerror = () => reject(new Error('Falha ao carregar o leitor Excel. Verifique sua conexão.'))
    document.head.append(script)
  }).catch(error => { excelLibraryPromise = null; throw error })
  return excelLibraryPromise
}
function projectImportPreview(result, filename = '') {
  const exists = result?.plan && existingProjectByName(result.plan.name, activePlans())
  if (exists) {
    result = { ...result, errors: [...(result.errors || []),
      'Projeto já existente: "' + exists.name + '". Altere o nome na aba Projeto e envie novamente.'] }
  }
  pendingProjectImport = result?.errors?.length ? null : result
  $('project-import-filename').textContent = filename ? 'Arquivo: ' + filename : ''
  $('project-import-feedback').textContent = ''
  const stats = $('project-import-overview')
  stats.replaceChildren()
  if (result?.plan) {
    for (const [label, text] of [
      ['Novo plano', result.plan.name],
      ['Demandas', result.tasks.length + ' tarefas · ' + result.buckets.length + ' etapas'],
      ['Período', (result.plan.startDate ? formatDate(result.plan.startDate) : 'Sem início') +
        ' → ' + (result.plan.dueDate ? formatDate(result.plan.dueDate) : 'Sem prazo')]
    ]) stats.append(node('div', { class: 'pm-import-stat' }, [
      node('small', { text: label }), node('strong', { text })
    ]))
  }
  const messages = $('project-import-messages')
  messages.replaceChildren()
  for (const [items, className, prefix] of [
    [result?.errors || [], 'pm-import-message pm-import-error', 'Erro: '],
    [result?.warnings || [], 'pm-import-message pm-import-warning', 'Atenção: ']
  ]) {
    for (const message of items.slice(0, 12)) messages.append(node('p', { class: className, text: prefix + message }))
    if (items.length > 12) messages.append(node('p', { class: className, text: 'Mais ' + (items.length - 12) + ' aviso(s). Corrija a planilha e tente novamente.' }))
  }
  const container = $('project-import-preview')
  container.replaceChildren()
  if (result?.tasks?.length) {
    const table = node('table', { class: 'pm-import-table' })
    table.append(node('thead', {}, node('tr', {}, ['Demanda', 'Responsáveis / equipe', 'Início', 'Prazo', 'Dependências'].map(label => node('th', { text: label })))))
    const body = node('tbody')
    const taskNameById = new Map(result.tasks.map(task => [task.id, task.title]))
    for (const task of result.tasks.slice(0, 20)) body.append(node('tr', {}, [
      node('td', {}, [node('span', { text: task.title }), node('small', { text: task.priority === 'urgent' ? 'Urgente' : task.priority === 'high' ? 'Alta prioridade' : '' })]),
      node('td', { text: [...task.assignees.map(person => person.name || person.email), task.team].filter(Boolean).join(' · ') || 'A definir' }),
      node('td', { text: task.startDate ? formatDate(task.startDate) : '—' }),
      node('td', { text: task.dueDate ? formatDate(task.dueDate) : '—' }),
      node('td', { text: task.dependencyIds.map(id => taskNameById.get(id) || '?').join('; ') || '—' })
    ]))
    table.append(body)
    container.append(table)
    if (result.tasks.length > 20) container.append(node('p', { class: 'pm-import-hint', text: 'Exibidas as primeiras 20 demandas de ' + result.tasks.length + '. Todas serão importadas.' }))
  }
  $('project-import-confirm').disabled = !pendingProjectImport || projectImportBusy
  if (!$('project-import-dialog').open) $('project-import-dialog').showModal()
}
async function openProjectExcel() {
  if (session.status !== 'authorized' || projectImportBusy) return
  $('project-import-file').click()
}
$('project-import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file || projectImportBusy || session.status !== 'authorized') return
  try {
    const xlsx = await plannerExcelLibrary()
    projectImportPreview(await readProjectFile(file, xlsx), file.name)
  } catch (error) {
    projectImportPreview({ errors: [error.message || 'Não foi possível ler o arquivo.'], warnings: [] }, file.name)
  }
})
$('project-import-confirm').addEventListener('click', async () => {
  if (!pendingProjectImport || projectImportBusy || session.status !== 'authorized') return
  const { plan, buckets, tasks } = pendingProjectImport
  const exists = existingProjectByName(plan.name, activePlans())
  if (exists) {
    projectImportPreview({ ...pendingProjectImport, errors: [
      'Projeto já existente: "' + exists.name + '". Altere o nome na aba Projeto e envie novamente.'
    ] }, '')
    return
  }
  const invalid = tasks.flatMap(task => validateTask(task, tasks))
  if (invalid.length) {
    projectImportPreview({ errors: [...new Set(invalid)], warnings: [] })
    return
  }
  const confirm = $('project-import-confirm')
  projectImportBusy = true
  confirm.disabled = true
  let createdPlan = false
  let savedTasks = 0
  const feedback = $('project-import-feedback')
  async function saveGroup(kind, records, onSaved = () => {}) {
    for (let index = 0; index < records.length; index += 5) {
      // Cada gravação preserva as regras e a versão própria do documento.
      const results = await Promise.allSettled(records.slice(index, index + 5).map(record => save(kind, record)))
      for (const result of results) if (result.status === 'fulfilled') onSaved()
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
    }
  }
  try {
    await action(async () => {
      feedback.textContent = 'Criando o novo plano…'
      await save('plans', plan)
      createdPlan = true
      feedback.textContent = 'Criando as colunas do quadro…'
      await saveGroup('buckets', buckets)
      await saveGroup('tasks', tasks, () => {
        savedTasks++
        feedback.textContent = 'Importando demandas: ' + savedTasks + ' de ' + tasks.length
      })
    }, 'Projeto "' + plan.name + '" importado com ' + tasks.length + ' demandas.')
    pendingProjectImport = null
    $('project-import-dialog').close()
    // Também mostra o plano recém-criado quando o autor ainda não é responsável por nenhuma demanda.
    pmShowAllPlans = true
    if (activePlans().some(item => item.id === plan.id)) {
      $('plan-filter').value = plan.id
      openPlanBoard(plan.id)
    } else {
      // O listener do Firestore ainda pode estar concluindo a sincronização.
      changeView('plans')
    }
  } catch (error) {
    feedback.textContent = createdPlan
      ? 'Importação interrompida: ' + (error.message || 'erro desconhecido') + '. O plano já foi criado e pode conter ' + savedTasks + ' demanda(s). Confira-o antes de tentar importar o mesmo arquivo novamente.'
      : 'Não foi possível criar o plano: ' + (error.message || 'erro desconhecido')
  } finally {
    projectImportBusy = false
    confirm.disabled = !pendingProjectImport
  }
})

function pmPlanArt(plan) {
  const name=String(plan.name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
  if(/louvor|musica|som|hino|ensaio|banda|cantor/.test(name))return 'music'
  if(/estudo|ensino|escola|biblia|formacao|seminario|teologia/.test(name))return 'study'
  if(/servico|diacon|social|cuidado|acolh|volunt|miss|visita|saf/.test(name))return 'service'
  return 'project'
}
function renderPlans(content) {
  const allPlans=activePlans().sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'))
  const mine=allPlans.filter(pmIsMyPlan)
  const plans=pmShowAllPlans?allPlans:mine
  content.append(pmHeader('Organização','Meus planos',
    mine.length+' plano(s) com participação',[
      button('↓ Base Excel',async()=>{
        try {downloadProjectTemplate(await plannerExcelLibrary())}
        catch(error){reportError(error)}
      },'pm-excel-action'),
      button('↑ Importar Excel',openProjectExcel,'pm-excel-action pm-excel-action-primary'),
      pmCreationButton('plan',()=>pmNewPlan())
    ]))
  const switcher=pmGroup('div','pm-plans-switch',[
    pmButton('Meus planos',()=>{pmShowAllPlans=false;render()},'pm-demand-tab'+(!pmShowAllPlans?' is-active':'')),
    pmButton('Todos os planos da Comissão',()=>{pmShowAllPlans=true;render()},'pm-demand-tab'+(pmShowAllPlans?' is-active':''))
  ])
  switcher.querySelectorAll('button').forEach((button,index)=>
    button.setAttribute('aria-pressed',String(Boolean(index)===pmShowAllPlans)))
  content.append(switcher)
  if(!plans.length){
    content.append(empty(pmShowAllPlans?'Nenhum plano disponível. Crie o primeiro plano da Comissão.':
      'Você ainda não possui planos associados ao seu e-mail. Consulte Todos os planos da Comissão ou crie um plano.'))
    return
  }
  const cards=node('div',{class:'plans-grid pm-plan-stack'})
  for(const plan of plans){
    const config=planCycleConfig(plan.id)
    const tasks=config?pmPlanCycleTasks(plan.id):liveTasks().filter(task=>task.planId===plan.id)
    const finished=tasks.filter(task=>task.status==='done').length
    const percentage=tasks.length?Math.round(finished*100/tasks.length):0
    const cycleDates=config?.unit==='week'?planCycleWindow(config,plan,pmPlanCycle(plan.id)):null
    const description=(config?'Recorrente · '+(cycleDates?
      formatDate(cycleDates.start)+' a '+formatDate(cycleDates.due):
      'Ciclo '+formatDate(pmPlanCycle(plan.id)))+' · ':'')+
      (plan.description||(plan.kind==='project'?'Projeto da Comissão':'Trabalho contínuo da Comissão'))
    const card=node('article',{class:'plan-card pm-plan-stack-card'})
    const visual=node('span',{class:'pm-plan-watermark pm-mark-'+pmPlanArt(plan),'aria-hidden':'true'})
    const emblem=node('span',{class:'plan-card-icon pm-plan-emblem','aria-hidden':'true',
      text:plan.name.slice(0,1).toLocaleUpperCase('pt-BR')})
    const copy=node('div',{class:'pm-plan-copy'})
    copy.append(
      node('span',{class:'pm-plan-kicker',text:config?'PLANO RECORRENTE':plan.kind==='project'?'PROJETO':'PLANO DE TRABALHO'}),
      button(plan.name,()=>openPlanBoard(plan.id),'plan-card-title'),
      node('p',{class:'plan-card-description',text:description}),
      node('p',{class:'plan-card-owner',text:'Responsável: '+planOwnerDisplay(plan)})
    )
    const progress=node('div',{class:'pm-plan-progress'})
    progress.append(
      node('div',{class:'plan-card-progress-label'},[
        node('span',{text:finished+' de '+tasks.length+' demandas concluídas'}),
        node('strong',{text:percentage+'%'})
      ]),
      node('div',{class:'plan-card-progress'},node('span',{style:'width:'+percentage+'%'})),
      node('small',{class:'pm-plan-progress-note',text:
        (tasks.length-finished)+' pendente(s) · '+tasks.filter(t=>isOverdue(t,todayISO())).length+' atrasada(s)'})
    )
    const footer=node('div',{class:'plan-card-footer'},[
      button('Abrir plano',()=>openPlanBoard(plan.id),'button button-small button-primary'),
      button('Editar plano',()=>openPlan(plan),'button button-small'),
      button('+ Demanda',()=>{openPlanBoard(plan.id);openTask(null,{planId:plan.id})},'button button-small')
    ])
    card.append(visual,emblem,copy,progress,footer)
    cards.append(card)
  }
  content.append(cards)
}

function renderEvents(content) {
  const events = liveEvents().filter(event => event.startDate)
  content.append(node('div', { class: 'event-reference-heading' }, [
    node('p', { text: 'Esta agenda serve de referência. As demandas são criadas dentro dos planos; ao editar uma tarefa, você pode selecionar o evento-alvo.' }),
    button('Meus planos', () => changeView('plans'), 'button button-small')
  ]))
  const years = [...new Set([eventsYear - 1, eventsYear, eventsYear + 1, ...events.map(event => Number(event.startDate.slice(0, 4)))])]
    .filter(year => Number.isInteger(year) && year > 2000 && year < 2200).sort((a, b) => a - b)
  const picker = node('select', { 'aria-label': 'Ano dos eventos', onChange: event => { eventsYear = Number(event.target.value); render() } },
    years.map(year => node('option', { value: year, text: String(year), selected: year === eventsYear })))
  content.append(node('div', { class: 'event-hub-controls' }, node('label', { class: 'event-year-label' }, ['Ano ', picker])))
  const query = value('search-filter').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const relevant = events.filter(event => event.startDate.startsWith(String(eventsYear)) && (!query ||
    [event.title, event.description || ''].join(' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query)))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title, 'pt-BR'))
  if (!relevant.length) return content.append(empty('Nenhum evento encontrado neste ano em ' + officialCalendarName() + '.'))
  const months = new Map()
  for (const event of displayCalendarEvents(relevant)) {
    const key = event.startDate.slice(0, 7)
    if (!months.has(key)) months.set(key, [])
    months.get(key).push(event)
  }
  for (const [month, items] of months) {
    const group = node('section', { class: 'planner-event-month' })
    const label = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month + '-01T12:00:00Z'))
    group.append(node('div', { class: 'event-month-heading' }, [node('h3', { text: label }), node('span', { class: 'badge', text: String(items.length) })]))
    group.append(node('div', { class: 'event-reference-list' }, items.map(event => node('div', { class: 'event-reference-row' }, [
      node('div', { class: 'event-day-badge' }, [node('strong', { text: String(Number(event.startDate.slice(-2))) }), node('small', { text: new Intl.DateTimeFormat('pt-BR', { month: 'short', timeZone: 'UTC' }).format(new Date(event.startDate + 'T12:00:00Z')) })]),
      node('div', {}, [button(event.title, () => openEvent(event), 'task-title'), node('small', { class: 'muted', text: eventDateLabel(event) + (event.status === 'cancelled' ? ' · Cancelado' : '') })]),
      button('Detalhes', () => openEvent(event), 'button button-small')
    ]))))
    content.append(group)
  }
}

function renderMyDay(content, tasks) {
  const mine = liveTasks().filter(task => (task.assignees || []).some(person => person.email?.toLowerCase() === session.email))
  const today = todayISO()
  const upcoming = addDays(today, 7)
  const groups = [
    ['Atrasadas', mine.filter(task => isOverdue(task, today))],
    ['Para hoje', mine.filter(task => task.status !== 'done' && task.dueDate === today)],
    ['Próximos 7 dias', mine.filter(task => task.status !== 'done' && task.dueDate > today && task.dueDate <= upcoming)],
    ['Outras demandas', mine.filter(task => task.status !== 'done' && (!task.dueDate || task.dueDate > upcoming))]
  ]
  if (currentView === 'home') groups.splice(2)
  content.append(node('div', { class: 'my-day-heading' }, [node('div', {}, [node('h3', { text: currentView === 'home' ? 'Prioridades do dia' : 'Minhas tarefas' }), node('p', { class: 'muted', text: 'Entregas atribuídas ao seu e-mail, organizadas por prazo.' })]), node('span', { class: 'badge', text: mine.filter(task => task.status !== 'done').length + ' pendente(s)' })]))
  if (currentView === 'home' && !groups.some(([, entries]) => entries.length)) content.append(empty('Nenhuma tarefa sua vence hoje e não há pendências atrasadas.'))
  else if (!mine.length) content.append(empty('Nenhuma tarefa atribuída ao seu e-mail.'))
  for (const [title, entries] of groups) if (entries.length) {
    const section = node('section', { class: 'my-day-group' })
    section.append(node('h3', { text: title + ' · ' + entries.length }))
    section.append(node('div', { class: 'my-day-list' }, entries.map(task => node('div', { class: 'my-day-item' }, [
      node('span', { class: 'my-day-indicator' + (isOverdue(task, today) ? ' late' : '') }),
      node('div', { class: 'my-day-item-detail' }, [button(task.title, () => openTask(task), 'task-title'), node('small', { text: [task.eventId ? liveEvents().find(event => event.id === task.eventId)?.title || 'Evento vinculado' : 'Demanda independente', task.dueDate ? formatDate(task.dueDate) : 'Sem prazo'].join(' · ') })]),
      node('span', { class: 'priority priority-' + task.priority, text: labels[task.priority] || 'Normal' }),
      button('Abrir', () => openTask(task), 'button button-small')
    ]))))
    content.append(section)
  }
  if (currentView === 'home') content.append(button('Ver todas as minhas tarefas', () => changeView('mine'), 'button button-small'))
}
function renderRoutines(content) {
  content.append(node('p', { class: 'muted', text: 'Rotinas semanais criam demandas recorrentes. Para um evento específico, crie demandas vinculadas à data oficial.' }), button('+ Nova rotina semanal', () => { if (requirePlan()) openRoutine() }, 'button button-primary'))
  const routines = state.routines.filter(routine => !routine.deleted && activePlans().some(plan => plan.id === routine.planId) && (!selectedPlan() || routine.planId === selectedPlan()))
  for (const routine of routines) {
    content.append(node('article', { class: 'routine-card' }, [
      node('h3', { text: routine.title }), node('p', { text: planName(routine.planId) + ' · ' + ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'][routine.weekday] }),
      node('p', { class: 'muted', text: assigneeText(routine.assignees) || 'Sem responsável' }),
      button('Editar', () => openRoutine(routine)),
      button('Gerar próximas 4 semanas', async () => { try { await action(() => generateRoutine(routine), 'Demandas da rotina atualizadas, sem duplicar as existentes.') } catch {} })
    ]))
  }
  if (!routines.length) content.append(empty('Nenhuma rotina cadastrada.'))
}
function calendarTrackingKey() {
  return 'ipcvt:public-calendar:' + (session.user?.uid || 'visitor') + ':' + calendarConfig.calendarId
}

function readCalendarTracking() {
  try {
    const entry = JSON.parse(localStorage.getItem(calendarTrackingKey()) || 'null')
    return entry && Array.isArray(entry.events) && Array.isArray(entry.unread) ? entry : null
  } catch { return null }
}

function writeCalendarTracking(events, unread) {
  try { localStorage.setItem(calendarTrackingKey(), JSON.stringify({ events, unread, mode: 'multi-v1' })) } catch { /* Armazenamento indisponível. */ }
}

function updateCalendarBadge() {
  const count = calendarUnread.length
  $('planner-notifications-button').hidden = session.status !== 'authorized'
  $('planner-notifications-count').hidden = !count
  $('planner-notifications-count').textContent = count > 99 ? '99+' : String(count)
  $('planner-notifications-button').title = count ? count + ' novidade(s) na agenda' : 'Nenhuma novidade na agenda'
}

async function refreshPublicCalendar() {
  if (session.status !== 'authorized' || calendarFetching) return
  calendarFetching = true
  const epoch = authEpoch
  const revision = calendarConfigRevision
  const config = calendarConfig
  const calendarId = config.calendarId
  try {
    const snapshot = await readPlannerPublicSources(config, { previousEvents: publicEvents })
    if (epoch !== authEpoch || calendarConfigRevision !== revision || session.status !== 'authorized') return
    const summary = summarizeCalendarEvents(snapshot.events)
    const previous = readCalendarTracking()
    const changes = previous ? diffCalendarEvents(previous.events, summary) : []
    // A primeira migração não cria alertas artificiais sobre as fontes
    // adicionais. Depois, alterações em qualquer fonte são notificadas.
    const sourceById = new Map(snapshot.events.map(event => [event.id, event.sourceCalendarId]))
    const oldSourceById = new Map(publicEvents.map(event => [event.id, event.sourceCalendarId]))
    const configuredIds = new Set(plannerPublicSources(config).map(source => source.calendarId))
    const relevantChanges = changes.filter(change => {
      const sourceId = sourceById.get(change.id) || oldSourceById.get(change.id)
      if (sourceId && !configuredIds.has(sourceId)) return false
      return previous?.mode === 'multi-v1' || change.type === 'removed' || sourceId === calendarId
    })
    calendarUnread = [...(previous?.unread || []), ...relevantChanges.map(change => ({
      ...change, detectedAt: new Date().toISOString()
    }))].slice(-50)
    writeCalendarTracking(summary, calendarUnread)
    publicSnapshot = snapshot
    publicEvents = snapshot.events
    calendarLastLoad = Date.now()
    calendarLoadError = ''
    updateCalendarBadge()
    render()
  } catch (error) {
    if (epoch !== authEpoch || calendarConfigRevision !== revision) return
    calendarLoadError = error?.message || 'Não foi possível atualizar os eventos.'
    render()
  } finally {
    calendarFetching = false
    if (session.status === 'authorized' && calendarConfigRevision !== revision) setTimeout(refreshPublicCalendar, 0)
  }
}

function startCalendarPolling() {
  if (calendarTimer) return
  refreshPublicCalendar()
  calendarTimer = setInterval(() => {
    if (document.visibilityState === 'visible') refreshPublicCalendar()
  }, hasDirectGoogleAccess() ? 2 * 60 * 1000 : 5 * 60 * 1000)
}

function stopCalendarPolling() {
  if (calendarTimer) clearInterval(calendarTimer)
  calendarTimer = null
  calendarFetching = false
}

// Assim como a agenda anual, busca as novidades ao retornar para a aba.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && session.status === 'authorized'
    && Date.now() - calendarLastLoad > 60 * 1000) void refreshPublicCalendar()
})

// Alterar as fontes na Agenda Anual em outra aba atualiza o Planner aberto,
// sem adicionar controles ou alterar sua apresentação.
window.addEventListener('storage', event => {
  if (event.key !== 'ipcvt:agenda:fontes:preferencias:v2') return
  render()
  if ($('pm-calendar-sources-dialog')?.open) plannerSourcePopup?.render()
  calendarConfigRevision++
  if (session.status === 'authorized') void refreshPublicCalendar()
})

function renderPublicIntegration(content) {
  const section = node('section', { class: 'integration-card' }, [
    node('h3', { text: officialCalendarName() + ' · calendário oficial' }),
    node('p', { text: 'Os eventos públicos aparecem na seção Agenda da igreja, para consulta e para vincular como evento-alvo de uma demanda. Nenhum integrante precisa conectar a própria conta Google. O Planner não escreve na agenda da igreja.' }),
    node('p', { class: 'calendar-sync-status', text: calendarLoadError
      ? calendarLoadError
      : publicSnapshot
        ? publicEvents.length + ' evento(s) carregado(s). '
          + (publicSnapshot.sourceKind === 'google-api' ? 'Google consultado em ' : 'Cópia importada em ')
          + new Date(publicSnapshot.generatedAt).toLocaleString('pt-BR') + '. '
          + (publicSnapshot.warning || '')
        : 'Buscando os eventos da agenda pública…' }),
    node('a', { class: 'button button-small', href: calendarWebUrl(calendarConfig.calendarId), target: '_blank', rel: 'noopener noreferrer', text: 'Abrir agenda oficial ↗' }),
    button(calendarFetching ? 'Verificando…' : 'Verificar novidades agora', () => refreshPublicCalendar(), 'button button-small')
  ])
  content.append(section)
  if (session.isAdmin) section.append(node('p', { class: 'muted', text: 'Para trocar o link da agenda oficial, use a engrenagem de Configurações ao lado do seu nome.' }))
}

function renderIntegrations(content) {
  renderPublicIntegration(content)
  if (!session.isAdmin) return
  const optional = node('details', { class: 'integration-card' })
  optional.append(node('summary', { text: 'Outras agendas Google (opcional)' }))
  content.append(optional)
  renderPrivateIntegrations(optional)
}

function renderPrivateIntegrations(content) {
  content.append(node('section', { class: 'integration-card' }, [
    node('h3', { text: 'Google Agenda' }),
    node('p', { text: 'Importe eventos das agendas selecionadas e compartilhe-os com os membros autorizados da Comissão. As agendas do Google permanecem intactas.' }),
    node('p', { class: 'muted', text: 'A conexão vale enquanto esta página estiver aberta. Use Atualizar eventos para buscar alterações; ao expirar, conecte novamente.' })
  ]))
  if (!session.isAdmin) { content.append(empty('A coordenação administra as agendas compartilhadas. Os eventos importados ficam disponíveis no calendário do Planner.')); return }
  const connect = button(googleClient ? 'Reconectar Google Agenda' : 'Conectar Google Agenda', async () => {
    connect.disabled = true
    try {
      const epoch = authEpoch
      const token = await store.connectGoogleCalendars()
      const client = new GoogleCalendarClient(token)
      const calendars = await client.listCalendars()
      if (epoch !== authEpoch || session.status !== 'authorized') return
      googleClient = client
      googleCalendars = calendars
      notice('Selecione apenas as agendas que deseja disponibilizar à Comissão.')
      render()
    } catch (error) { reportError(error) }
    finally { connect.disabled = false }
  }, 'button button-primary')
  content.append(connect)
  if (!googleClient) return
  const choices = node('div', { class: 'integration-card' })
  for (const calendar of googleCalendars) {
    const readable = ['reader', 'writer', 'owner'].includes(calendar.accessRole)
    choices.append(node('label', { class: 'calendar-choice' }, [
      node('input', { type: 'checkbox', checked: calendarSelection.has(calendar.id), disabled: !readable, value: calendar.id, onChange: event => { if (event.target.checked) calendarSelection.add(calendar.id); else calendarSelection.delete(calendar.id) } }),
      node('span', { text: calendar.summary || calendar.id }), node('small', { class: 'muted', text: readable ? 'Disponibilizar à Comissão' : 'Sem permissão para detalhes' })
    ]))
  }
  if (!googleCalendars.length) choices.append(node('p', { text: 'Nenhuma agenda disponível. Adicione a agenda compartilhada à sua conta no Google Agenda e reconecte.' }))
  content.append(choices)
  const from = node('input', { type: 'date', value: integrationRange.from, 'aria-label': 'Importar eventos a partir de', onChange: event => { integrationRange.from = event.target.value } })
  const to = node('input', { type: 'date', value: integrationRange.to, 'aria-label': 'Importar eventos até', onChange: event => { integrationRange.to = event.target.value } })
  const update = button(importBusy ? 'Atualizando…' : 'Atualizar eventos', async () => {
    if (!calendarSelection.size) return notice('Selecione ao menos uma agenda.')
    if (!from.value || !to.value || from.value > to.value || dayDiff(from.value, to.value) > 366) return notice('Escolha um intervalo válido de até um ano.', true)
    const selected = googleCalendars.filter(calendar => calendarSelection.has(calendar.id))
    if (!await confirmAction('Disponibilizar eventos à Comissão?', 'Os eventos de ' + selected.map(calendar => calendar.summary).join(', ') + ' serão visíveis para os membros autorizados da Comissão.')) return
    update.disabled = true
    importBusy = true
    const epoch = authEpoch
    let count = 0
    let reviewed = 0
    try {
      await action(async () => {
        for (const calendar of selected) {
          const events = await googleClient.readEvents(calendar, { from: from.value, to: to.value })
          for (const imported of events) {
            if (epoch !== authEpoch || !session.isAdmin) throw new Error('A sessão mudou. Conecte a agenda novamente.')
            const previous = byId('events', imported.id)
            if (!previous && !imported.startDate) continue
            const next = { ...(previous || {}), ...imported }
            if (!next.title && next.startDate) next.title = 'Evento sem título'
            await save('events', next)
            count++
            if (previous && (previous.startDate !== next.startDate || (previous.status !== next.status && next.status === 'cancelled'))) reviewed += await updateRelativeDates(previous, next)
          }
        }
      })
      notice(count + ' evento(s) atualizado(s).' + (reviewed ? ' ' + reviewed + ' demanda(s) precisam de revisão de prazos.' : ''))
      render()
    } catch (error) {
      if (error.code === 'GOOGLE_AUTH_EXPIRED') { googleClient = null; googleCalendars = []; render() }
      notice(count + ' evento(s) salvo(s) antes da interrupção. ' + error.message, true)
    } finally { importBusy = false; if (session.status === 'authorized' && currentView === 'integrations') render() }
  }, 'button button-primary')
  update.disabled = importBusy
  content.append(node('div', { class: 'toolbar' }, [node('label', {}, ['De ', from]), node('label', {}, ['Até ', to]), update]))
  content.append(node('p', { class: 'muted', text: 'Eventos recorrentes são importados por ocorrência. Reimportar atualiza o mesmo evento. Eventos cancelados preservam as demandas e aparecem com a indicação de cancelamento.' }))
}
async function updateRelativeDates(previous, next) {
  let review = 0
  for (const task of liveTasks().filter(item => item.eventId === next.id && item.dateMode === 'event')) {
    const proposed = addDays(next.startDate, Number(task.dueOffsetDays || 0))
    const wasRelative = task.dueDate === addDays(previous.startDate, Number(task.dueOffsetDays || 0))
    const candidate = { ...task, dueDate: proposed, startDate: task.startDate === task.dueDate ? proposed : task.startDate }
    if (next.status === 'cancelled' || task.status !== 'todo' || task.checklist?.some(item => item.done) || !wasRelative || proposed < todayISO() || validateTask(candidate, state.tasks).length) {
      review++
      await save('tasks', { ...task, reviewRequired: true, reviewReason: next.status === 'cancelled' ? 'O evento foi cancelado. Confira esta demanda.' : 'O evento mudou de data. Confira o prazo desta demanda.' })
      continue
    }
    await save('tasks', { ...candidate, reviewRequired: false, reviewReason: '' })
  }
  return review
}
const taskFilterIds = ['plan-filter', 'team-filter', 'assignee-filter', 'status-filter', 'event-filter']
const taskViews = new Set(['board', 'list', 'calendar', 'calendar-all', 'gantt', 'summary'])
function clearTaskFilters() {
  for (const id of taskFilterIds) $(id).value = ''
  $('search-filter').value = ''
}
function changeView(view, { preserveFilters = false } = {}) {
  const previous = currentView
  if (view === 'gantt' && previous !== 'gantt') selectGanttPlanContext(selectedPlan())
  if (!preserveFilters && (!taskViews.has(view) || !taskViews.has(previous))) clearTaskFilters()
  currentView = view
  $('mobile-more-menu').open = false
  if($('pm-more'))$('pm-more').open=false
  pmSidebarClose()
  if (['integrations', 'routines'].includes(view) || (view === 'list' && !selectedPlan())) $('nav-extras').open = true
  render()
}

function chooseView(control) {
  const insidePlan = !!control.closest('.plan-view-tabs')
  if (control.dataset.view === 'calendar-all') {
    calendarMode = control.dataset.calendarMode || calendarMode
    clearTaskFilters()
    changeView('calendar-all', { preserveFilters: true })
    return
  }
  if (control.closest('.pm-primary-nav') && ['board','gantt'].includes(control.dataset.view)) {
    clearTaskFilters()
    changeView(control.dataset.view,{preserveFilters:true})
    return
  }
  if (control.dataset.view === 'list' && !insidePlan) {
    clearTaskFilters()
    changeView('list', { preserveFilters: true })
    return
  }
  changeView(control.dataset.view, { preserveFilters: insidePlan })
}


/* IPCVT Premium: a mesma estrutura de dados, com uma interface focada em
   Semana, Mês, Demandas, Kanban, Gantt, Domingo e Equipes.
   Nenhum registro de exemplo é criado no Firebase. */
let pmDemandTab = 'all'
let pmFiltersOpen = false
let pmPriorityFilter = ''
let pmDateStartFilter = ''
let pmDateDueFilter = ''
let pmSearchOpen = false
let pmGroupMenuOpen = false
let pmShowAllPlans = false
let pmSundayTab = 'overview'
let pmSundayCursor = todayISO()
let pmGanttCursor = todayISO()
const pmWeeks = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const pmMonthNames = new Intl.DateTimeFormat('pt-BR', {month:'long',year:'numeric',timeZone:'UTC'})
const pmShort = (date, options={day:'numeric',month:'short',timeZone:'UTC'}) =>
  new Intl.DateTimeFormat('pt-BR',options).format(new Date(date+'T12:00:00Z'))
const pmDayName = date => pmWeeks[new Date(date+'T12:00:00Z').getUTCDay()]
function pmWeekStart(date) {
  return addDays(date, -((new Date(date+'T12:00:00Z').getUTCDay()+6)%7))
}
function pmSunday(date) { return addDays(pmWeekStart(date),6) }
// Rebuild on each render so counts and day details use the same visible events.
let calendarEventsByDate = null
function pmEvents(date) {
  if (!calendarEventsByDate) {
    calendarEventsByDate = new Map()
    const events = liveEvents().filter(event => event.startDate && event.status !== 'cancelled')
    for (const event of displayCalendarEvents(events)) {
      if (!calendarEventsByDate.has(event.startDate)) calendarEventsByDate.set(event.startDate, [])
      calendarEventsByDate.get(event.startDate).push(event)
    }
  }
  return calendarEventsByDate.get(date) || []
}
function pmTasks(date,tasks) { return tasks.filter(task=>(task.dueDate || task.startDate)===date) }
function pmNewTask(date='', defaults={}) {
  if (!requirePlan()) return
  openTask(null, taskCreationContext({
    plans: state.plans, buckets: state.buckets, tasks: liveTasks(),
    planId: selectedPlan(), eventId: value('event-filter'),
    defaults: { team: value('team-filter'), ...(date ? { dueDate: date } : {}), ...defaults }
  }))
}
function pmNewPlan(date='') { openPlan(null,date?{kind:'project',startDate:date,dueDate:date}:{}) }
function pmCreationButton(kind, handler, label='') {
  const plan = kind === 'plan'
  const control = pmButton('',handler,(plan?'pm-light-button pm-create-plan':'pm-primary-button pm-create-demand')+' pm-create-button')
  control.append(pmIcon(plan?'plan':'demand'),pmText('span','',label||(plan?'Novo plano':'Nova demanda')))
  return control
}
function pmCalendarSelector() {
  const selector=pmGroup('div','pm-calendar-switch')
  selector.setAttribute('role','group')
  selector.setAttribute('aria-label','Visualização do calendário')
  for(const [id,label] of [['week','Semana'],['month','Mês'],['year','Ano']]){
    const item=pmButton('',()=>{
      calendarMode=id
      render()
    },'pm-calendar-choice')
    item.append(pmIcon(id),pmText('span','',label))
    item.setAttribute('aria-pressed',String(calendarMode===id))
    item.setAttribute('title','Exibir calendário por '+label.toLowerCase())
    selector.append(item)
  }
  return selector
}
function pmGroup(tag,cls,children=[]) { return node(tag,{class:cls},children) }
function pmText(tag,cls,text) { return node(tag,{class:cls,text}) }
function pmButton(label,handler,cls='pm-light-button') { return button(label,handler,cls) }
function pmIcon(kind='calendar') {
  const paths={
    plan:'M3 7h7l2-3h9v17H3zM15 11v6m-3-3h6',
    demand:'M4 3h16v18H4zM8 8l2 2 4-4M8 15h8m-8 3h5',
    clock:'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
    search:'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13m5-2 5 6',
    filter:'M4 4h16v3l-6 6v6l-4 2v-8L4 7z',
    flag:'M8 21V4m0 1c5-4 7 4 12 0v10c-5 4-7-4-12 0',
    team:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21v-2a7 7 0 0 1 14 0v2m1-17a4 4 0 0 1 0 8m3 3a6 6 0 0 1 2 5v1',
    music:'M9 18V5l11-2v13M9 5l11-2M9 8l11-2M9 18c0 2-6 3-6 0s6-3 6 0m11-2c0 2-6 3-6 0s6-3 6 0',
    // Máscaras clássicas de teatro: comédia (à frente) e tragédia (atrás).
    theater:'M12.3 4.2c2.8-1.3 5.7-1.3 8.5-.1v5.8c0 3-1.7 5.4-4.1 7l-2-1.4 M14.6 7h.01 M18.5 7h.01 M14.1 11.5q2.2-2.7 4.8 0 M3.3 8.5c2.8-1.3 5.8-1.3 8.6 0v5.3c0 3-1.9 5.7-4.3 7.2-2.7-1.7-4.3-4.2-4.3-7.2z M5.6 11.6h.01 M9.5 11.6h.01 M5.1 15.3q2.4 2.6 4.8 0',
    camera:'M3 6h12v12H3zM15 10l6-4v12l-6-4z',
    mixer:'M5 3v4m0 4v10m7-18v10m0 4v4m7-18v3m0 4v11M3 7h4v4H3zM10 13h4v4h-4zM17 6h4v4h-4z',
    screen:'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M19 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0z M5 10.5h5m-5 3h5M5 18v2m14-2v2',
    church:'M3 21V10l9-7 9 7v11H3m6 0v-7h6v7M12 2v7m-3-4h6',
    checklist:'M8 4h13v17H3V4h3m2-2h8v4H8zM7 11l2 2 3-4m2 3h4M7 17h11',
    resource:'M3 7h18v14H3zM5 3h14v4M3 11h18m-12 3h6',
    document:'M6 2h9l4 4v16H6zM14 2v5h5M9 12h7m-7 4h7',
    circle:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    calendar:'M4 5h16v16H4zM8 2v6m8-6v6M4 10h16m-11 4h6m-6 3h3',
    week:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M9 11v10m6-10v10',
    month:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M9 10v11m6-11v11M3 15h18',
    year:'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18'
  }
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','pm-icon');svg.setAttribute('aria-hidden','true')
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[kind]||paths.calendar);svg.append(path)
  return svg
}
function teamRecords(){
  return state.tasks.map(parseTeamMetadata).filter(Boolean)
}
function plannerTeamNames(){
  const found=new Map()
  for(const name of [...teams,...state.tasks.filter(task=>!task.deleted).map(task=>task.team),...teamRecords().map(item=>item.name)]){
    const key=normalizedTeamName(name)
    if(key&&!found.has(key))found.set(key,String(name).trim())
  }
  return [...found.values()].sort((a,b)=>a.localeCompare(b,'pt-BR'))
}
function teamRecordByName(name){
  const key=normalizedTeamName(name)
  return teamRecords().find(entry=>normalizedTeamName(entry.name)===key)||null
}
function teamIconElement(icon,name=''){
  if(icon?.type==='svg'){
    try{
      const validated=sanitizeTeamSvg(icon.value)
      return node('img',{class:'pm-team-svg-icon',src:teamSvgUrl(validated),
        alt:'','aria-hidden':'true',decoding:'async'})
    }catch{
      return pmIcon('team')
    }
  }
  return pmIcon(icon?.value||teamPresetFor(name))
}
function pmTeamIcon(team=''){
  return teamIconElement(teamRecordByName(team)?.icon,team)
}
let teamEditorIcon={type:'preset',value:'team'}
let teamEditorName=''
function renderTeamIconPicker(){
  const options=$('team-icon-choices')
  options.replaceChildren()
  for(const [id,label] of TEAM_ICON_PRESETS){
    const choice=pmButton('',()=>{
      teamEditorIcon={type:'preset',value:id}
      $('team-svg-file').value=''
      $('team-feedback').textContent=''
      renderTeamIconPicker()
    },'pm-team-icon-choice')
    choice.setAttribute('aria-pressed',String(teamEditorIcon.type==='preset'&&teamEditorIcon.value===id))
    choice.setAttribute('aria-label','Usar ícone '+label)
    choice.title=label
    choice.append(pmIcon(id),pmText('span','',label))
    options.append(choice)
  }
  const preview=$('team-icon-preview')
  preview.replaceChildren(teamIconElement(teamEditorIcon))
  $('team-icon-preview-label').textContent=teamEditorIcon.type==='svg'
    ? 'SVG personalizado selecionado'
    : 'Ícone: '+(TEAM_ICON_PRESETS.find(([id])=>id===teamEditorIcon.value)?.[1]||'Pessoas')
}
function openTeamEditor(name=''){
  teamEditorName=String(name||'').trim()
  const saved=teamRecordByName(teamEditorName)
  teamEditorIcon=saved?.icon||{type:'preset',value:teamPresetFor(teamEditorName)}
  $('team-form').reset()
  $('team-feedback').textContent=''
  $('team-dialog-title').textContent=teamEditorName?'Editar ícone da equipe':'Nova equipe'
  $('team-name').value=teamEditorName
  $('team-name').readOnly=Boolean(teamEditorName)
  $('team-name-hint').textContent=teamEditorName
    ? 'O nome permanece vinculado às demandas existentes. Você pode alterar o ícone sem perder os registros.'
    : 'A nova equipe ficará disponível nas demandas, nos filtros e no painel Equipes.'
  $('team-submit').textContent=teamEditorName?'Salvar ícone':'Criar equipe'
  renderTeamIconPicker()
  $('team-dialog').showModal()
  if(!teamEditorName)$('team-name').focus()
}
$('team-svg-file').addEventListener('change',async event=>{
  const file=event.target.files?.[0]
  if(!file)return
  try{
    if(file.size>9000||file.size===0)throw new Error('O arquivo SVG deve ter até 9 KB.')
    if(!/\.svg$/i.test(file.name)&&file.type!=='image/svg+xml')
      throw new Error('Selecione um arquivo com extensão .svg.')
    const clean=sanitizeTeamSvg(await file.text())
    teamEditorIcon={type:'svg',value:clean}
    $('team-feedback').textContent=''
    renderTeamIconPicker()
  }catch(error){
    $('team-feedback').textContent=error.message
    event.target.value=''
  }
})
$('team-form').addEventListener('submit',async event=>{
  event.preventDefault()
  const submit=$('team-submit')
  submit.disabled=true
  try{
    const name=String($('team-name').value||'').normalize('NFC').trim().replace(/\s+/g,' ')
    if(!name||name.length>80)throw new Error('Informe um nome de equipe com até 80 caracteres.')
    const found=plannerTeamNames().find(current=>normalizedTeamName(current)===normalizedTeamName(name))
    if(!teamEditorName&&found)throw new Error('A equipe '+found+' já existe. Abra o cartão dela para alterar o ícone.')
    if(teamEditorName&&normalizedTeamName(teamEditorName)!==normalizedTeamName(name))
      throw new Error('Para preservar as demandas, o nome da equipe existente não pode ser alterado neste formulário.')
    const id=await teamMetadataId(name)
    const prior=state.tasks.find(task=>task.id===id)
    let plan=activePlans().find(item=>item.id===prior?.planId)||activePlans()[0]
    if(!plan){
      const created=await store.ensureStandardPlan('independent')
      plan=created.plan
    }
    const record=teamMetadataTask(name,teamEditorIcon,plan.id,id,prior||null)
    await action(()=>save('tasks',record),teamEditorName?'Ícone da equipe atualizado.':'Equipe criada com sucesso.')
    $('team-dialog').close()
    render()
  }catch(error){
    $('team-feedback').textContent=error?.message||'Não foi possível salvar a equipe.'
  }finally{submit.disabled=false}
})
function pmEventLine(event) {
  return pmGroup('span','',[pmIcon('clock'),pmText('span','',pmEventText(event))])
}
function pmHeader(kicker,title,meta='',actions=[]) {
  return pmGroup('div','pm-page-header',[
    pmGroup('div','pm-page-heading',[
      pmText('span','pm-kicker',kicker),
      pmGroup('div','pm-heading-line',[
        pmText('h2','pm-heading-title',title),
        meta ? pmText('span','pm-heading-meta',meta) : null
      ])
    ]),
    pmGroup('div','pm-header-actions',actions)
  ])
}
function pmPager(mode='week') {
  const shift=delta=>{
    if(mode==='month'){
      const value=new Date(calendarDate.slice(0,7)+'-01T12:00:00Z')
      value.setUTCMonth(value.getUTCMonth()+delta)
      calendarDate=value.toISOString().slice(0,10)
    }else if(mode==='year') calendarDate=String(Number(calendarDate.slice(0,4))+delta)+'-01-01'
    else if(mode==='gantt') pmGanttCursor=addDays(pmGanttCursor,delta*28)
    else if(mode==='sunday') pmSundayCursor=addDays(pmSundayCursor,delta*7)
    else calendarDate=addDays(calendarDate,delta*7)
    selectedCalendarDay=calendarDate
    render()
  }
  const today=()=>{
    if(mode==='gantt') pmGanttCursor=todayISO()
    else if(mode==='sunday') pmSundayCursor=todayISO()
    else calendarDate=todayISO()
    selectedCalendarDay=todayISO()
    render()
  }
  return pmGroup('div','pm-pager',[
    pmButton('‹',()=>shift(-1),'pm-arrow-button'),
    pmButton('Hoje',today,'pm-light-button'),
    pmButton('›',()=>shift(1),'pm-arrow-button')
  ])
}
function pmPerson(task) {
  const person=task.assignees?.[0]
  return person?.name || person?.email || task.team || 'Sem responsável'
}
function pmInitials(text) {
  const parts=String(text||'IP').trim().split(/\s+/).filter(Boolean)
  return (parts.length>1?parts[0][0]+parts[parts.length-1][0]:parts[0]?.slice(0,2)||'IP').toLocaleUpperCase('pt-BR')
}
function pmAvatarFor(task) {
  const person=pmPerson(task)
  const avatar=pmText('span','pm-mini-avatar',pmInitials(person))
  avatar.title=person
  return avatar
}
function pmEventButton(event,compact=false) {
  return pmButton(event.title,()=>openEvent(event),compact?'pm-event-line pm-compact':'pm-event-line')
}
function pmTaskButton(task,compact=false) {
  const line=pmButton(task.title,()=>openTask(task),compact?'pm-task-line pm-compact':'pm-task-line')
  line.classList.toggle('pm-done',task.status==='done')
  if(isOverdue(task,todayISO()))line.classList.add('pm-overdue')
  if(taskRecurrence(task))line.title=recurrenceLabel(task)
  return line
}
function pmEventText(event) {
  return eventDateLabel(event)==='Dia inteiro'?event.title:eventDateLabel(event)+' · '+event.title
}
function pmWeekView(content,tasks) {
  const monday=pmWeekStart(calendarDate)
  const sunday=addDays(monday,6)
  const dates=Array.from({length:7},(_,i)=>addDays(monday,i))
  const events=dates.flatMap(pmEvents)
  const pending=tasks.filter(task=>task.status!=='done'&&task.dueDate>=monday&&task.dueDate<=sunday)
    .sort((a,b)=>(a.dueDate||'').localeCompare(b.dueDate||'')||
      (['urgent','high','normal','low'].indexOf(a.priority)-['urgent','high','normal','low'].indexOf(b.priority)))
  const header=pmHeader('PLANEJAMENTO SEMANAL','Semana',
    pmShort(monday,{day:'numeric',month:'long',timeZone:'UTC'})+' a '+pmShort(sunday,{day:'numeric',month:'long',timeZone:'UTC'}),[
      pmPager('week'),
      pmCalendarSelector(),
      pmCreationButton('plan',()=>pmNewPlan()),
      pmCreationButton('task',()=>pmNewTask())
    ])
  const agenda=pmGroup('section','pm-week-agenda')
  agenda.append(pmGroup('div','pm-week-section-heading',[
    pmText('h3','','Agenda da semana'),
    pmText('span','',events.length+' evento(s) registrado(s)')
  ]))
  const columns=pmGroup('div','pm-week-columns')
  for(const date of dates){
    const isSunday=new Date(date+'T12:00:00Z').getUTCDay()===0
    const dayEvents=pmEvents(date)
    const col=pmGroup('div','pm-week-column'+(isSunday?' pm-week-column-sunday':'')+(date===todayISO()?' pm-week-column-today':''))
    const dayHead=pmButton('',()=>pmDayDetails(date,tasks),'pm-week-column-head')
    dayHead.setAttribute('aria-label','Detalhes de '+formatDate(date))
    dayHead.append(pmText('span','pm-week-column-name',pmDayName(date).toUpperCase()),
      pmText('strong','pm-week-column-date',String(Number(date.slice(-2)))))
    col.append(dayHead)
    const entries=pmGroup('div','pm-week-column-events')
    for(const event of dayEvents){
      const card=pmButton('',()=>openEvent(event),'pm-week-event-card')
      card.append(pmText('span','pm-week-event-time',eventDateLabel(event)),
        pmText('strong','pm-week-event-title',event.title))
      entries.append(card)
    }
    if(!dayEvents.length)entries.append(pmText('span','pm-week-empty','Sem eventos'))
    col.append(entries)
    const count=pmTasks(date,tasks).filter(task=>task.status!=='done').length
    if(count)col.append(pmButton(count+' demanda(s)',()=>pmDayDetails(date,tasks),'pm-week-day-tasks'))
    columns.append(col)
  }
  const scroll=pmGroup('div','pm-week-columns-scroll',[columns])
  scroll.setAttribute('tabindex','0')
  scroll.setAttribute('aria-label','Agenda de segunda-feira a domingo')
  agenda.append(scroll)
  const aside=pmGroup('aside','pm-week-pending')
  const pendingTitle=pmGroup('div','pm-week-section-heading',[
    pmGroup('div','pm-pending-title',[pmIcon('checklist'),pmText('h3','','Pendências')]),
    pmButton('Ver todas',()=>changeView('list'),'pm-week-see-all')
  ])
  aside.append(pendingTitle,pmText('p','pm-week-pending-sub','Demandas com prazo nesta semana'))
  const list=pmGroup('div','pm-week-pending-list')
  if(!pending.length)list.append(pmText('p','pm-week-pending-empty','Nenhuma demanda pendente nesta semana.'))
  for(const task of pending){
    const checkbox=node('input',{
      type:'checkbox',
      'aria-label':'Concluir '+task.title,
      onChange:async event=>{
        try{await pmComplete(task,event.target.checked)}catch{event.target.checked=false}
      }
    })
    const entry=pmGroup('div','pm-week-pending-row',[
      checkbox,
      pmGroup('div','pm-week-pending-copy',[
        pmButton(task.title,()=>openTask(task),'pm-week-pending-task'),
        pmText('span','',pmPerson(task))
      ]),
      pmText('time','pm-week-pending-due',task.dueDate?pmShort(task.dueDate):'')
    ])
    list.append(entry)
  }
  aside.append(list)
  const sundayCard=pmButton('',()=>pmDayDetails(sunday,tasks),'pm-week-sunday-summary')
  sundayCard.append(pmIcon('church'),pmGroup('span','',[
    pmText('strong','','Domingo, '+pmShort(sunday,{day:'numeric',month:'long',timeZone:'UTC'})),
    pmText('small','','Ver os detalhes dos cultos e suas demandas')
  ]))
  aside.append(sundayCard)
  content.append(header,pmGroup('div','pm-week-planner-layout',[agenda,aside]))
}
function pmMonthDates(date) {
  const first=date.slice(0,7)+'-01'
  const start=addDays(first,-new Date(first+'T12:00:00Z').getUTCDay())
  const next=new Date(first+'T12:00:00Z');next.setUTCMonth(next.getUTCMonth()+1)
  const monthEnd=addDays(next.toISOString().slice(0,10),-1)
  const number=Math.ceil((new Date(first+'T12:00:00Z').getUTCDay()+Number(monthEnd.slice(-2)))/7)*7
  return Array.from({length:number},(_,i)=>addDays(start,i))
}
function pmMonthView(content,tasks) {
  const label=pmMonthNames.format(new Date(calendarDate.slice(0,7)+'-01T12:00:00Z'))
  const layout=pmGroup('div','pm-month-layout')
  const calendar=pmGroup('div','pm-month-calendar')
  const weekday=pmGroup('div','pm-month-weekday-row')
  for(const day of ['DOM','SEG','TER','QUA','QUI','SEX','SÁB'])weekday.append(pmText('span','',day))
  const dates=pmGroup('div','pm-month-grid')
  for(const date of pmMonthDates(calendarDate)){
    const eventItems=pmEvents(date),taskItems=pmTasks(date,tasks)
    const btn=pmGroup('button','pm-month-cell'+(date.slice(0,7)!==calendarDate.slice(0,7)?' pm-other-month':'')+(date===selectedCalendarDay?' pm-selected':'')+(date===todayISO()?' pm-today':'')+(pmDayName(date)==='Dom'?' pm-dom':''))
    btn.type='button';btn.setAttribute('aria-label',formatDate(date)+': '+eventItems.length+' eventos e '+taskItems.length+' demandas')
    btn.append(pmText('strong','pm-date-number',String(Number(date.slice(-2)))))
    for(const event of eventItems.slice(0,2))btn.append(pmText('span','pm-month-entry pm-month-event',event.title))
    for(const task of taskItems.slice(0,Math.max(0,2-eventItems.length)))btn.append(pmText('span','pm-month-entry pm-month-task',task.title))
    if(eventItems.length+taskItems.length>2)btn.append(pmText('small','pm-month-extra','+'+(eventItems.length+taskItems.length-2)))
    btn.addEventListener('click',()=>{selectedCalendarDay=date;render()})
    dates.append(btn)
  }
  calendar.append(weekday,dates)
  const selectedEvents=pmEvents(selectedCalendarDay),selectedTasks=pmTasks(selectedCalendarDay,tasks)
  const aside=pmGroup('aside','pm-month-aside',[
    pmText('h3','','Eventos do dia'),
    pmText('p','pm-aside-date',pmShort(selectedCalendarDay,{day:'numeric',month:'long',weekday:'short',timeZone:'UTC'}))
  ])
  const eventList=pmGroup('div','pm-aside-events')
  if(!selectedEvents.length)eventList.append(pmText('p','pm-muted','Nenhum evento oficial neste dia.'))
  for(const event of selectedEvents){
    const card=pmButton('',()=>openEvent(event),'pm-aside-event')
    card.append(pmGroup('strong','',[pmText('span','pm-check-icon','✓'),pmText('span','',event.title)]),pmText('small','',eventDateLabel(event)))
    eventList.append(card)
  }
  aside.append(eventList,pmText('h3','pm-aside-subtitle','Demandas do dia'))
  const list=pmGroup('div','pm-aside-tasks')
  if(!selectedTasks.length)list.append(pmText('p','pm-muted','Nenhuma demanda com prazo neste dia.'))
  for(const task of selectedTasks){
    const item=pmGroup('div','pm-aside-task')
    const check=node('input',{type:'checkbox',class:'pm-aside-check',checked:task.status==='done','aria-label':'Concluir '+task.title,onChange:async e=>{try{await pmComplete(task,e.target.checked)}catch{e.target.checked=task.status==='done'}}})
    item.append(check,pmGroup('span','pm-aside-task-copy',[pmButton(task.title,()=>openTask(task),'pm-aside-task-title'),pmText('small','',pmPerson(task))]),pmText('span','pm-aside-priority pm-priority-'+task.priority,''))
    list.append(item)
  }
  aside.append(list)
  if(new Date(selectedCalendarDay+'T12:00:00Z').getUTCDay()===0)
    aside.append(pmButton('Preparação do domingo',()=>pmDayDetails(selectedCalendarDay,tasks),'pm-light-button pm-sunday-detail-link'))
  else aside.append(pmButton('Ver detalhes  →',()=>pmDayDetails(selectedCalendarDay,tasks),'pm-text-link'))
  const calendarMain=pmGroup('section','pm-month-main',[
    pmHeader('Calendário',label.replace(/^./,x=>x.toUpperCase()),'',[
      pmPager('month'),
      pmCalendarSelector()
    ]),
    calendar
  ])
  layout.append(calendarMain,aside)
  content.append(layout)
}
function pmYearView(content,tasks) {
  const year=calendarDate.slice(0,4)
  const grid=pmGroup('div','pm-year-grid')
  for(let month=1;month<=12;month++){
    const first=year+'-'+String(month).padStart(2,'0')+'-01'
    const name=pmShort(first,{month:'long',timeZone:'UTC'})
    const card=pmGroup('section','pm-year-month')
    const heading=pmButton(name.replace(/^./,letter=>letter.toUpperCase()),()=>{
      calendarDate=first;selectedCalendarDay=first;calendarMode='month';render()
    },'pm-year-month-name')
    heading.setAttribute('aria-label','Abrir '+name+' de '+year)
    const weekdays=pmGroup('div','pm-year-weekdays',pmWeeks.map(day=>pmText('span','',day)))
    const dates=pmGroup('div','pm-year-dates')
    for(const date of pmMonthDates(first)){
      if(date.slice(0,7)!==first.slice(0,7)){dates.append(node('span',{'aria-hidden':'true'}));continue}
      const events=pmEvents(date),dayTasks=pmTasks(date,tasks)
      const day=pmButton('',()=>{selectedCalendarDay=date;pmDayDetails(date,tasks)},'pm-year-day'+(date===todayISO()?' pm-year-today':''))
      day.setAttribute('aria-label','Ver detalhes de '+formatDate(date)+': '+events.length+' eventos e '+dayTasks.length+' demandas')
      day.setAttribute('aria-haspopup','dialog')
      day.append(pmText('span','',String(Number(date.slice(-2)))))
      const marks=pmGroup('span','pm-year-marks')
      if(events.length)marks.append(pmText('i','pm-year-event-dot',''))
      if(dayTasks.length)marks.append(pmText('i','pm-year-task-dot',''))
      marks.setAttribute('aria-hidden','true');day.append(marks);dates.append(day)
    }
    card.append(heading,weekdays,dates);grid.append(card)
  }
  content.append(pmHeader('Calendário',year,'',[
    pmPager('year'),pmCalendarSelector(),pmCreationButton('plan',()=>pmNewPlan()),pmCreationButton('task',()=>pmNewTask())
  ]),pmText('p','pm-year-legend','Verde: eventos da igreja · Dourado: demandas. Selecione um dia para ver os detalhes.'),grid)
}
function pmDayDetails(date,tasks) {
  const dialog=pmGroup('dialog','editor-dialog compact-dialog')
  const heading=pmGroup('div','dialog-heading',[
    pmGroup('div','',[pmText('p','eyebrow',officialCalendarName()),pmText('h2','',pmShort(date,{day:'numeric',month:'long',timeZone:'UTC'}))]),
    pmButton('×',()=>dialog.close(),'icon-button')
  ])
  heading.querySelector('button').setAttribute('aria-label','Fechar detalhes do dia')
  const body=pmGroup('div','dialog-body')
  const events=pmEvents(date),dayTasks=pmTasks(date,tasks)
  if(new Date(date+'T12:00:00Z').getUTCDay()===0){
    const ids=new Set(events.flatMap(event=>event.groupedEventIds || [event.id])),start=pmWeekStart(date)
    const related=tasks.filter(task=>ids.has(task.eventId)&&task.dueDate>=start&&task.dueDate<=date)
    const todayIds=new Set(dayTasks.map(task=>task.id))
    const work=[...dayTasks,...related.filter(task=>!todayIds.has(task.id))]
    const complete=work.filter(task=>task.status==='done').length
    body.append(pmGroup('div','pm-day-sunday-summary',[
      pmIcon('church'),
      pmGroup('div','',[pmText('strong','','Preparação do domingo'),pmText('span','',complete+' de '+work.length+' demandas concluídas')])
    ]))
    const preparation=related.filter(task=>!todayIds.has(task.id))
    if(preparation.length){
      body.append(pmText('h3','pm-section-title','Preparação na semana'))
      body.append(...preparation.map(pmTaskButton))
    }
  }
  body.append(pmText('h3','pm-section-title','Eventos do dia'))
  body.append(...(events.length?events.map(event=>pmEventButton(event)):[pmText('p','pm-muted','Nenhum evento oficial neste dia.')]))
  body.append(pmText('h3','pm-section-title','Demandas do dia'))
  body.append(...(dayTasks.length?dayTasks.map(task=>pmTaskButton(task)):[pmText('p','pm-muted','Nenhuma demanda com prazo neste dia.')]))
  dialog.setAttribute('aria-label','Detalhes de '+formatDate(date))
  dialog.append(heading,body,pmGroup('div','dialog-footer',[
    pmCreationButton('plan',()=>{dialog.close();pmNewPlan(date)}),
    pmCreationButton('task',()=>{dialog.close();pmNewTask(date)})
  ]))
  dialog.addEventListener('close',()=>dialog.remove(),{once:true})
  document.body.append(dialog);dialog.showModal()
}
function pmIsMine(task){return (task.assignees||[]).some(person=>person.email?.toLowerCase()===session.email)}
const planOwnerEmail=plan=>String(plan?.ownerEmail||plan?.createdBy||'').toLowerCase().trim()
let authorizedPlanMembers=null
let ownerDirectoryRequest=0
function planOwnerCandidates(plan) {
  const known=new Map()
  const add=(email,name='')=>{
    const normalized=String(email||'').toLowerCase().trim()
    if(!normalized||!normalized.includes('@'))return
    const friendly=String(name||'').trim()
    if(!known.has(normalized)||(!known.get(normalized)&&friendly))known.set(normalized,friendly)
  }
  add(session.email,session.name)
  for(const member of authorizedPlanMembers||[])add(member.email,member.name)
  for(const task of state.tasks)for(const person of task.assignees||[])add(person.email,person.name)
  for(const candidate of state.plans)add(candidate.ownerEmail,candidate.ownerName)
  add(plan?.ownerEmail,plan?.ownerName)
  add(plan?.createdBy)
  return known
}
function planOwnerDisplay(plan) {
  const email=planOwnerEmail(plan)
  if(!email)return 'Não definido'
  const name=String(plan?.ownerName||planOwnerCandidates(plan).get(email)||'').trim()
  return name&&name.toLowerCase()!==email?name+' · '+email:email
}
function updatePlanOwnerSuggestions(plan){
  const candidates=planOwnerCandidates(plan)
  const list=$('plan-owner-suggestions')
  list.replaceChildren(...[...candidates].sort((a,b)=>(a[1]||a[0]).localeCompare(b[1]||b[0],'pt-BR'))
    .map(([email,name])=>node('option',{value:email,label:name||email})))
  return candidates
}
function loadAuthorizedPlanOwners(plan) {
  updatePlanOwnerSuggestions(plan)
  if(!session.isAdmin||authorizedPlanMembers)return
  const request=++ownerDirectoryRequest
  void store.listActiveCommissionMembers().then(members=>{
    if(request!==ownerDirectoryRequest||session.status!=='authorized')return
    authorizedPlanMembers=members
    if($('plan-dialog').open)updatePlanOwnerSuggestions(plan)
  }).catch(()=>{
    // Membros já atribuídos continuam sugeridos; o campo aceita e-mail.
  })
}
function pmIsMyPlan(plan) {
  const email=(session.email||'').toLowerCase()
  if(!email)return false
  return planOwnerEmail(plan)===email
    || liveTasks().some(task=>task.planId===plan.id&&pmIsMine(task))
    || state.routines.some(routine=>!routine.deleted&&routine.planId===plan.id&&
      (routine.assignees||[]).some(person=>(person.email||'').toLowerCase()===email))
}
function pmTaskListItems(tasks){
  return tasks.filter(task=>(pmDemandTab!=='mine'||pmIsMine(task))&&
    (!pmPriorityFilter||task.priority===pmPriorityFilter)&&
    pmMatchesDate(task,'startDate',pmDateStartFilter)&&
    pmMatchesDate(task,'dueDate',pmDateDueFilter))
}
function pmPriorityLabel(key){return ({urgent:'Urgente',high:'Alta',normal:'Média',low:'Baixa'})[key]||'Normal'}
function pmComplete(task,checked){
  const status=checked?'done':'todo'
  const bucket=standardBucket(task.planId,status)
  return action(()=>save('tasks',{...task,status,bucketId:bucket?.id||(pmIsReview(task)?'':task.bucketId)}),checked?'Demanda concluída.':'Demanda reaberta.')
}
function pmMatchesDate(task,field,rule){
  if(!rule)return true
  const date=task[field]||''
  const today=todayISO()
  if(rule==='none')return !date
  if(!date)return false
  if(rule==='today')return date===today
  if(rule==='week')return date>=pmWeekStart(today)&&date<=addDays(pmWeekStart(today),6)
  if(rule==='next7')return date>=today&&date<=addDays(today,7)
  if(rule==='past')return date<today
  return true
}
function pmDueCategory(task){
  if(task.status==='done')return 'done'
  if(!task.dueDate)return 'none'
  if(task.dueDate<todayISO())return 'late'
  if(task.dueDate===todayISO())return 'today'
  if(task.dueDate<=addDays(todayISO(),7))return 'soon'
  return 'future'
}
const pmDueCategories=[
  ['late','Atrasadas'],['today','Hoje'],['soon','Próximos 7 dias'],
  ['future','Mais adiante'],['none','Sem prazo'],['done','Concluídas']
]
function pmGroupTaskLabel(task){
  if(boardGrouping==='plan')return planName(task.planId)
  if(boardGrouping==='priority')return pmPriorityLabel(task.priority)
  if(boardGrouping==='dueDate')return pmDueCategories.find(([id])=>id===pmDueCategory(task))?.[1]||'Sem prazo'
  if(boardGrouping==='team')return task.team||'Sem equipe'
  if(boardGrouping==='event')return liveEvents().find(event=>event.id===task.eventId)?.title||'Sem evento-alvo'
  if(boardGrouping==='bucket')return bucketName(task.bucketId)
  if(boardGrouping==='assignee')return pmPerson(task)
  return pmIsReview(task)?'Em revisão':(labels[task.status]||'A fazer')
}
function pmDueGroups(tasks){
  const columns=pmDueCategories.map(([id,label])=>({
    id,label,defaults:{},tone:id==='done'?'done':id==='late'?'urgent':'neutral',
    tasks:tasks.filter(task=>pmDueCategory(task)===id)
  })).filter(group=>group.tasks.length)
  return columns.length?columns:[{id:'none',label:'Sem prazo',defaults:{},tone:'neutral',tasks:[]}]
}
function pmMenuOption(label,active,onSelect){
  const item=pmButton('',onSelect,'pm-popover-option')
  item.setAttribute('aria-pressed',String(active))
  item.append(pmText('span','pm-popover-check',active?'✓':''),pmText('span','',label))
  return item
}
function pmMenuSection(title,icon,items){
  const group=pmGroup('details','pm-filter-category')
  const summary=pmGroup('summary','pm-filter-category-title',[
    pmIcon(icon),pmText('span','',title),pmText('span','pm-filter-chevron','›')
  ])
  group.append(summary,pmGroup('div','pm-filter-choices',items))
  return group
}
async function migrateLegacyRoutines(){
  if(migratingRoutines)return
  const items=state.routines.filter(routine=>routine.active!==false&&
    activePlans().some(plan=>plan.id===routine.planId))
  if(!items.length)return
  if(!await confirmAction('Converter rotinas antigas?',
    'As rotinas serão transformadas em demandas recorrentes semanais. Os registros e as ocorrências antigas serão preservados, sem duplicar tarefas.'))return
  migratingRoutines=true
  let converted=0
  try{
    for(const routine of items){
      // A migração é retomável: nenhuma rotina é desativada antes de a
      // nova série ser gravada com sucesso.
      const plan=routineMigrationPlan(routine,state.tasks,todayISO())
      if(!plan)continue
      if(plan.mode!=='already'){
        await save('tasks',plan.template,{
          rotationConfig:{
            mode:'fixed',advance:'scheduled',
            people:(plan.template.assignees||[]).map(person=>({...person}))
          }
        })
      }
      await save('routines',{...routine,active:false})
      converted++
    }
    notice(converted+' rotina(s) convertida(s). Você pode acompanhar tudo em Minhas tarefas.')
  }catch(error){
    notice(converted+' rotina(s) convertida(s). Não foi possível concluir as demais: '+
      (error?.message||'verifique sua conexão.'),true)
  }finally{
    migratingRoutines=false
    if(session.status==='authorized')render()
  }
}
function pmTaskTools(content,tasks,mode){
  content.append(pmHeader('Trabalho da Comissão','Minhas tarefas','',[pmCreationButton('task',()=>pmNewTask())]))
  const legacy=state.routines.filter(routine=>routine.active!==false&&
    activePlans().some(plan=>plan.id===routine.planId))
  if(legacy.length){
    const banner=pmGroup('section','pm-legacy-routines-banner',[
      pmGroup('div','pm-legacy-routines-message',[
        pmIcon('checklist'),
        pmGroup('div','',[
          pmText('strong','','Unificar '+legacy.length+' rotina(s) antiga(s)'),
          pmText('small','','Converter para demandas recorrentes sem perder as tarefas ou o histórico existente.')
        ])
      ]),
      pmButton('Converter rotinas',()=>migrateLegacyRoutines(),'pm-light-button pm-legacy-convert')
    ])
    content.append(banner)
  }
  const toggle=pmGroup('div','pm-task-mode')
  for(const [id,label,icon] of [['list','Grade','document'],['board','Quadro','plan']]){
    const option=pmButton('',()=>changeView(id,{preserveFilters:true}),'pm-mode-button')
    option.append(pmIcon(icon),pmText('span','',label))
    option.setAttribute('aria-pressed',String(mode===id))
    toggle.append(option)
  }
  const countAll=tasks.filter(task=>(!pmPriorityFilter||task.priority===pmPriorityFilter)&&pmMatchesDate(task,'startDate',pmDateStartFilter)&&pmMatchesDate(task,'dueDate',pmDateDueFilter)).length
  const countMine=tasks.filter(task=>pmIsMine(task)&&(!pmPriorityFilter||task.priority===pmPriorityFilter)&&pmMatchesDate(task,'startDate',pmDateStartFilter)&&pmMatchesDate(task,'dueDate',pmDateDueFilter)).length
  const scope=pmGroup('div','pm-task-scopes')
  for(const [id,label,count] of [['all','Todos',countAll],['mine','Atribuídos a mim',countMine]]){
    const option=pmButton(label+(count?' ('+count+')':''),()=>{pmDemandTab=id;render()},'pm-scope-button')
    option.setAttribute('aria-pressed',String(pmDemandTab===id));scope.append(option)
  }
  const input=node('input',{
    id:'pm-demand-search',type:'search',value:$('search-filter').value,
    placeholder:'Pesquisar tarefas','aria-label':'Pesquisar tarefas',
    onInput:event=>{
      const pos=event.target.selectionStart
      $('search-filter').value=event.target.value
      render()
      const next=$('pm-demand-search')
      if(next){next.focus({preventScroll:true});try{next.setSelectionRange(pos,pos)}catch{}}
    }
  })
  const searchBox=pmGroup('div','pm-task-search')
  const searchToggle=pmButton('',()=>{
    pmSearchOpen=!pmSearchOpen
    render()
    if(pmSearchOpen)$('pm-demand-search')?.focus({preventScroll:true})
  },'pm-toolbar-icon')
  searchToggle.setAttribute('aria-label',pmSearchOpen?'Fechar pesquisa':'Pesquisar tarefas')
  searchToggle.setAttribute('aria-expanded',String(pmSearchOpen))
  searchToggle.append(pmIcon('search'))
  searchBox.append(searchToggle)
  if(pmSearchOpen||value('search-filter'))searchBox.append(input)
  const filterMenu=pmGroup('details','pm-filter-menu')
  filterMenu.open=pmFiltersOpen
  filterMenu.addEventListener('toggle',()=>{if(filterMenu.isConnected)pmFiltersOpen=filterMenu.open})
  const summary=pmGroup('summary','pm-toolbar-icon pm-filter-summary',[pmIcon('filter')])
  summary.setAttribute('aria-label','Filtrar tarefas')
  summary.setAttribute('title','Filtrar tarefas')
  const active=!!(pmPriorityFilter||pmDateStartFilter||pmDateDueFilter||
    ['plan-filter','team-filter','status-filter','assignee-filter','event-filter'].some(id=>$(id).value))
  if(active)summary.append(pmText('span','pm-filter-indicator',''))
  const popup=pmGroup('div','pm-task-popover',[
    pmGroup('div','pm-task-popover-head',[
      pmText('strong','','Filtrar por'),
      pmButton('Limpar tudo',()=>{
        clearTaskFilters();pmPriorityFilter='';pmDateStartFilter='';pmDateDueFilter='';pmFiltersOpen=false;render()
      },'pm-popover-clear')
    ])
  ])
  const makeChoices=(kind,options,read,write)=>pmMenuSection(kind,kind==='Prioridade'?'flag':kind==='Status'?'circle':'calendar',
    options.map(([id,label])=>pmMenuOption(label,read()===id,()=>{write(id);pmFiltersOpen=false;render()})))
  popup.append(
    makeChoices('Prioridade',[['','Todas'],['urgent','Urgente'],['high','Alta'],['normal','Normal'],['low','Baixa']],()=>pmPriorityFilter,v=>pmPriorityFilter=v),
    makeChoices('Status',[['','Todos'],['todo','A fazer'],['doing','Em andamento'],['done','Concluída']],()=>value('status-filter'),v=>$('status-filter').value=v),
    makeChoices('Data de início',[['','Qualquer data'],['today','Hoje'],['week','Esta semana'],['next7','Próximos 7 dias'],['past','Antes de hoje'],['none','Sem data']],()=>pmDateStartFilter,v=>pmDateStartFilter=v),
    makeChoices('Data de conclusão',[['','Qualquer data'],['today','Hoje'],['week','Esta semana'],['next7','Próximos 7 dias'],['past','Antes de hoje'],['none','Sem prazo']],()=>pmDateDueFilter,v=>pmDateDueFilter=v)
  )
  popup.append(pmMenuSection('Outros filtros','plan',[
    pmFilterSelect('plan-filter','Plano'),
    pmFilterSelect('team-filter','Equipe'),
    pmFilterSelect('assignee-filter','Responsável'),
    pmFilterSelect('event-filter','Evento-alvo')
  ]))
  filterMenu.append(summary,popup)
  const groupingLabels=[
    ['status','Status','checklist'],['dueDate','Data de conclusão','calendar'],
    ['plan','Plano','plan'],['priority','Prioridade','flag'],
    ['team','Equipe','team'],['bucket','Etapa (bucket)','checklist'],
    ['event','Evento-alvo','calendar'],['assignee','Responsável','team']
  ]
  const name=groupingLabels.find(([id])=>id===boardGrouping)?.[1]||'Status'
  const grouping=pmGroup('details','pm-group-menu')
  grouping.open=pmGroupMenuOpen
  grouping.addEventListener('toggle',()=>{if(grouping.isConnected)pmGroupMenuOpen=grouping.open})
  const groupSummary=pmGroup('summary','pm-group-summary',[
    pmIcon('checklist'),pmText('span','','Agrupar por: '+name),pmText('span','pm-group-chevron','⌄')
  ])
  const groupOptions=pmGroup('div','pm-group-popover')
  for(const [id,label,icon] of groupingLabels){
    const option=pmButton('',()=>{
      boardGrouping=id;pmGroupMenuOpen=false;render()
    },'pm-group-option')
    option.setAttribute('aria-pressed',String(boardGrouping===id))
    option.append(pmIcon(icon),pmText('span','',label),pmText('span','pm-group-check',boardGrouping===id?'✓':''))
    groupOptions.append(option)
  }
  grouping.append(groupSummary,groupOptions)
  content.append(pmGroup('div','pm-task-toolbar',[
    pmGroup('div','pm-task-toolbar-start',[
      toggle,pmText('span','pm-task-toolbar-divider',''),scope,
      pmGroup('div','pm-task-toolbar-icons',[searchBox,filterMenu])
    ]),
    grouping
  ]))
}

// Shared dependency indicators for the task grid and board. Resolve against
// all active tasks, not just the ones currently displayed by the filters.
function pmDependencyIndex(visibleTasks){
  const dependentTasks=visibleTasks.filter(task=>task.dependencyIds?.length)
  const result=new Map()
  if(!dependentTasks.length)return result
  const all=liveTasks()
  const byTaskId=new Map(all.map(task=>[task.id,task]))
  const resolved=resolveGanttDependencies(all,dependentTasks)
  const append=(id,entry)=>{
    if(!result.has(id))result.set(id,[])
    result.get(id).push(entry)
  }
  for(const link of [...resolved.links,...resolved.outOfView]){
    const predecessor=byTaskId.get(link.from)
    if(predecessor)append(link.to,{
      task:predecessor,title:predecessor.title,
      status:predecessor.status==='done'?'Concluída':pmIsReview(predecessor)?'Em revisão':labels[predecessor.status]||'A fazer',
      done:predecessor.status==='done',date:link.dateAligned?link.predecessorDate:''
    })
  }
  for(const missing of resolved.missing){
    append(missing.to,{
      title:byId('tasks',missing.from)?.title||'Demanda anterior indisponível',
      status:missing.reason==='ocorrência correspondente ainda não gerada'?'Ocorrência ainda não gerada':'Indisponível',
      done:false
    })
  }
  return result
}
function pmDependencyPanel(task,index,mode){
  if(!task.dependencyIds?.length)return mode==='list'?pmText('span','pm-muted','—'):null
  const entries=index.get(task.id)||[]
  if(mode==='list'){
    const panel=node('div',{class:'pm-task-dependency-list',style:'display:grid;gap:5px;min-width:125px;max-width:260px;'})
    const items=entries.length?entries:[{title:'Dependência não resolvida',status:'Indisponível',done:false}]
    for(const entry of items){
      const kind=!entry.task?'missing':entry.done?'done':pmIsReview(entry.task)?'review':entry.task.status==='doing'?'doing':'todo'
      const icons={
        todo:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18','var(--ds-muted,var(--pm-muted))'],
        doing:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2','var(--ds-blue,#3979d5)'],
        done:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M8 12l3 3 5-6','var(--ds-accent,var(--pm-green))'],
        review:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M8 12h8 M12 8v8','var(--ds-amber,#a06e22)'],
        missing:['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v6 M12 16h.01','var(--ds-red,#a93c38)']
      }
      const [pathData,color]=icons[kind]
      const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
      icon.setAttribute('viewBox','0 0 24 24')
      icon.setAttribute('role','img')
      const description=entry.status+(entry.date?' · '+pmShort(entry.date):'')
      icon.setAttribute('aria-label',description)
      icon.setAttribute('style','width:14px;height:14px;flex:0 0 14px;display:block;color:'+color)
      const tip=document.createElementNS(icon.namespaceURI,'title')
      tip.textContent=description
      const path=document.createElementNS(icon.namespaceURI,'path')
      path.setAttribute('d',pathData)
      path.setAttribute('fill','none')
      path.setAttribute('stroke','currentColor')
      path.setAttribute('stroke-width','1.9')
      path.setAttribute('stroke-linecap','round')
      path.setAttribute('stroke-linejoin','round')
      icon.append(tip,path)
      const title=entry.task?pmButton(entry.title,()=>openTask(entry.task),'pm-table-task'):pmText('span','',entry.title)
      title.style.cssText='font-size:12px;line-height:1.4;white-space:normal;overflow-wrap:anywhere;min-width:0;text-align:left;'
      title.title=(entry.task?'Abrir demanda anterior: ':'')+entry.title+' · '+description
      panel.append(node('div',{class:'pm-task-dependency-item',style:'display:flex;align-items:center;gap:6px;min-width:0'},[icon,title]))
    }
    return panel
  }
  // An unresolved reference must never be shown as ready.
  const ready=entries.length>0&&entries.every(entry=>entry.done)
  const heading=pmText('span','pm-kanban-ontrack '+(ready?'pm-kanban-on-time':'pm-kanban-today'),
    ready?'Liberada':'Aguardando dependência')
  heading.style.whiteSpace='normal'
  const panel=node('div',{
    class:'pm-task-dependency-panel',
    style:'display:grid;gap:5px;min-width:0;justify-items:start;'+(mode==='board'?'margin-top:8px;padding-top:8px;border-top:1px solid var(--pm-border)':'min-width:140px;max-width:260px')
  },[heading])
  if(!entries.length)panel.append(node('small',{text:'Dependência não resolvida',style:'font-size:11px;color:var(--pm-muted)'}))
  for(const entry of entries){
    const title=entry.task
      ?pmButton(entry.title,()=>openTask(entry.task),'pm-table-task')
      :pmText('span','',entry.title)
    title.style.cssText='font-size:11px;line-height:1.4;white-space:normal;overflow-wrap:anywhere;min-width:0;'
    if(entry.task)title.title='Abrir demanda anterior: '+entry.title
    const status=pmText('span','pm-kanban-ontrack '+(entry.done?'pm-kanban-complete':'pm-kanban-no-due'),entry.status)
    status.style.whiteSpace='normal'
    const detail=node('div',{style:'display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0'},[
      status,entry.date?node('small',{text:pmShort(entry.date),style:'font-size:10px;color:var(--pm-muted)'}):null
    ])
    panel.append(node('div',{style:'display:grid;gap:3px;min-width:0;max-width:100%'},[title,detail]))
  }
  panel.addEventListener('dragstart',event=>{event.preventDefault();event.stopPropagation()})
  return panel
}

function pmGridPriorityFlag(priority){
  const kind=['low','normal','high','urgent'].includes(priority)?priority:'normal'
  const title=kind==='normal'?'Normal':pmPriorityLabel(kind)
  const color={low:'var(--ds-muted,var(--pm-muted))',normal:'var(--ds-amber,#a06e22)',high:'var(--ds-red,#a93c38)',urgent:'var(--ds-red,#a93c38)'}[kind]
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
  icon.setAttribute('viewBox','0 0 24 24')
  icon.setAttribute('aria-hidden','true')
  icon.setAttribute('style','width:17px;height:17px;display:block;flex:none')
  const path=document.createElementNS(icon.namespaceURI,'path')
  path.setAttribute('d','M5 21V3m0 1c4-3 8 3 14 0v10c-6 3-10-3-14 0')
  path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8')
  path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round')
  path.setAttribute('fill',kind==='urgent'?'currentColor':'none')
  icon.append(path)
  return node('span',{class:'pm-grid-priority-flag',role:'img',title:'Prioridade: '+title,'aria-label':'Prioridade: '+title,style:'display:inline-flex;align-items:center;gap:3px;color:'+color},[
    icon,kind==='urgent'?node('span',{'aria-hidden':'true',text:'!',style:'font-size:12px;font-weight:750'}):null
  ])
}
function pmDemandView(content,tasks) {
  pmTaskTools(content,tasks,'list')
  function statusOrder(task) {
    if (task.status === 'done') return 3
    if (pmIsReview(task)) return 2
    return task.status === 'doing' ? 1 : 0
  }
  const groupLabel = task => {
    const label = pmGroupTaskLabel(task)
    return task.status === 'done' && boardGrouping !== 'status' && boardGrouping !== 'dueDate'
      ? 'Concluídas · ' + label : label
  }
  const sorted = pmTaskListItems(tasks).sort((a, b) => {
    const completed = Number(a.status === 'done') - Number(b.status === 'done')
    const group = boardGrouping === 'status' ? 0 : groupLabel(a).localeCompare(groupLabel(b), 'pt-BR')
    return completed || group || statusOrder(a) - statusOrder(b)
      || (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
  })
  const rows = sorted.map((task, i) => ({
    task, label: i === 0 || groupLabel(sorted[i-1]) !== groupLabel(task) ? groupLabel(task) : ''
  }))
  const table=pmGroup('table','pm-demand-table')
  table.append(node('thead',{},node('tr',{},['','Demanda','Plano','Equipe','Responsável','Prazo','Status','Prioridade',''].map(x=>node('th',{scope:'col',text:x})))))
  const body=node('tbody')
  for(const {task,label} of rows){
    if(label)body.append(node('tr',{class:'pm-group-row'},node('td',{colSpan:9,text:label})))
    const check=node('input',{type:'checkbox',checked:task.status==='done','aria-label':'Concluir '+task.title,onChange:async e=>{try{await pmComplete(task,e.target.checked)}catch{e.target.checked=task.status==='done'}}})
    body.append(node('tr',{},[
      node('td',{},check),
      node('td',{},[pmButton(task.title,()=>openTask(task),'pm-table-task'),taskRecurrence(task)?pmText('small','task-repeat-badge','↻ '+recurrenceLabel(task)):null]),
      node('td',{text:planName(task.planId)}),
      node('td',{},pmText('span','pm-team-tag',task.team||'Sem equipe')),
      node('td',{},pmGroup('div','pm-table-person',[pmAvatarFor(task),pmText('span','',pmPerson(task))])),
      node('td',{class:isOverdue(task,todayISO())?'pm-overdue':'' ,text:task.dueDate?pmShort(task.dueDate):'Sem prazo'}),
      node('td',{},pmText('span','pm-status-chip pm-status-'+task.status,labels[task.status]||'A fazer')),
      node('td',{},pmGridPriorityFlag(task.priority)),
      node('td',{},pmButton('⋮',()=>openTask(task),'pm-table-menu'))
    ]))
  }
  table.append(body)
  const wrap=pmGroup('div','pm-demand-table-wrap',[table])
  content.append(wrap)
  if(!rows.length)content.append(pmText('p','pm-muted','Nenhuma demanda encontrada para esta visualização.'))
}
function pmReviewBucket(planId) {
  return state.buckets.find(b=>!b.deleted&&b.planId===planId&&/revis[aã]o/i.test(b.name))
}
function pmIsReview(task) {return task.status!=='done'&&!!pmReviewBucket(task.planId)&&pmReviewBucket(task.planId)?.id===task.bucketId}
async function pmMoveTo(task,group) {
  let bucket
  let status=group
  if(group==='review'){
    status='doing'
    bucket=pmReviewBucket(task.planId)
    if(!bucket){
      const entry={id:newId(),planId:task.planId,name:'Em Revisão',order:40}
      await save('buckets',entry)
      bucket=entry
    }
  }else bucket=standardBucket(task.planId,status)
  await save('tasks',{...task,status,bucketId:bucket?.id||(pmIsReview(task)?'':task.bucketId)})
}
function pmFilterSelect(id,label) {
  const source=$(id)
  return node('label',{class:'pm-dropdown'},[
    node('span',{class:'pm-dropdown-caption',text:label}),
    node('select',{value:source.value,'aria-label':label,onChange:e=>{source.value=e.target.value;render()}},
      [...source.options].map(o=>node('option',{value:o.value,text:o.textContent,selected:o.value===source.value})))
  ])
}
const pmChecklistSaving = new Set()
function pmKanbanView(content,tasks) {
  pmTaskTools(content,tasks,'board')
  const focused=pmTaskListItems(tasks)
  const dependencyIndex=pmDependencyIndex(focused)
  const groups=(boardGrouping==='dueDate'?pmDueGroups(focused):groupBoardTasks({grouping:boardGrouping,tasks:focused,plans:state.plans,buckets:state.buckets,events:liveEvents(),teams,planId:selectedPlan(),eventId:value('event-filter')}))
    .filter(group=>boardGrouping!=='status'||group.id!=='review'||group.tasks.length)
  const editingPlan=activePlans().find(plan=>plan.id===selectedPlan())
  const filterbar=pmGroup('div','pm-board-controls pm-board-subtools',[
    editingPlan?pmButton('Editar etapas',()=>{openPlan(editingPlan);$('plan-buckets').focus()},'pm-light-button'):null
  ])
  const board=pmGroup('div','pm-premium-board'+(groups.length>4?' pm-board-many':''))
  board.style.setProperty('--board-columns',Math.max(1,groups.length))
  for(const group of groups) {
    const items=group.tasks
    const col=pmGroup('section','pm-kanban-column pm-column-'+(group.tone||'neutral'))
    col.setAttribute('data-group-id',group.id)
    col.setAttribute('aria-label',group.label)
    col.append(pmGroup('div','pm-kanban-heading',[pmText('h3','',group.label),pmText('span','',String(items.length))]))
    const stack=pmGroup('div','pm-kanban-stack')
    for(const task of items){
      const card=pmGroup('article','pm-kanban-task')
      card.draggable=boardGrouping!=='dueDate'&&!pmChecklistSaving.has(task.id);card.setAttribute('data-task-id',task.id)
      card.addEventListener('dragstart',e=>{draggedTask=task.id;draggedTaskGroup=group.id;e.dataTransfer?.setData('text/plain',task.id)})
      const doneToggle=node('input',{
        type:'checkbox',
        class:'pm-kanban-complete-toggle',
        disabled:pmChecklistSaving.has(task.id),
        checked:task.status==='done',
        'aria-label':(task.status==='done'?'Reabrir demanda: ':'Concluir demanda: ')+task.title,
        title:task.status==='done'?'Reabrir demanda':'Concluir demanda',
        onChange:async event=>{
          const control=event.currentTarget
          control.disabled=true
          try{await pmComplete(task,control.checked)}
          catch{control.checked=task.status==='done'}
          finally{control.disabled=false}
        }
      })
      card.append(pmGroup('div','pm-kanban-title-line',[
        doneToggle,pmButton(task.title,()=>openTask(task),'pm-kanban-title')
      ]))
      if(taskRecurrence(task))card.append(pmText('small','task-repeat-badge','↻ '+recurrenceLabel(task)))
      card.append(pmText('small','pm-kanban-plan',planName(task.planId)))
      const assigned=(task.assignees||[]).map(person=>person.name||person.email).filter(Boolean)
      const responsible=assigned.length
        ? assigned.slice(0,2).join(', ')+(assigned.length>2?' +'+(assigned.length-2):'')
        : 'Sem responsável'
      const owners=pmGroup('div','pm-kanban-owner',[
        pmIcon('team'),
        pmText('span','pm-kanban-owner-text',responsible)
      ])
      owners.title=assigned.length?assigned.join(', '):'Nenhum responsável atribuído'
      const today=todayISO()
      const dueLabel=task.dueDate?formatDate(task.dueDate):'Sem prazo'
      const timing=task.status==='done'
        ? {text:'Concluída',className:'pm-kanban-ontrack pm-kanban-complete'}
        : !task.dueDate
          ? {text:'Sem prazo',className:'pm-kanban-ontrack pm-kanban-no-due'}
          : isOverdue(task,today)
            ? {text:'Em atraso',className:'pm-kanban-ontrack pm-kanban-late'}
            : task.dueDate===today
              ? {text:'Vence hoje',className:'pm-kanban-ontrack pm-kanban-today'}
              : {text:'Em dia',className:'pm-kanban-ontrack pm-kanban-on-time'}
      const due=pmGroup('div','pm-kanban-due',[pmIcon('calendar'),pmText('span','',dueLabel)])
      due.title=task.dueDate?'Prazo: '+dueLabel:'Demanda sem prazo cadastrado'
      card.append(pmGroup('div','pm-kanban-details',[
        owners,
        pmGroup('div','pm-kanban-dates',[due,pmText('span',timing.className,timing.text)])
      ]))
      const dependencies=pmDependencyPanel(task,dependencyIndex,'board')
      if(dependencies)card.append(dependencies)
      if(task.checklist?.length){
        const checklist=task.checklist
        const completed=checklist.filter(item=>item.done).length
        const heading=node('div',{
          text:'Checklist · '+completed+'/'+checklist.length,
          style:'font-size:11px;font-weight:600;color:var(--pm-muted);margin-bottom:5px'
        })
        const list=node('ul',{
          'aria-label':'Checklist da demanda',
          style:'list-style:none;margin:0;padding:0;display:grid;gap:4px'
        })
        list.addEventListener('dragstart',event=>{event.preventDefault();event.stopPropagation()})
        for(const item of checklist){
          const control=node('input',{
            type:'checkbox',
            checked:item.done,
            disabled:pmChecklistSaving.has(task.id),
            'aria-label':item.text,
            style:'appearance:auto;accent-color:#54896b;width:13px;height:13px;flex:0 0 13px;margin:1px 0 0;cursor:pointer',
            onChange:async event=>{
              const checkbox=event.currentTarget
              const checked=checkbox.checked
              const current=byId('tasks',task.id)
              if(pmChecklistSaving.has(task.id)||!current||current.deleted||
                !current.checklist?.some(entry=>entry.id===item.id)){
                checkbox.checked=item.done
                return
              }
              pmChecklistSaving.add(task.id)
              card.draggable=false
              doneToggle.disabled=true
              list.querySelectorAll('input').forEach(input=>{input.disabled=true})
              const email=session.email
              try{
                const saved=await action(()=>save('tasks',{
                  ...current,
                  checklist:current.checklist.map(entry=>entry.id===item.id?{...entry,done:checked}:entry)
                }),'Demanda atualizada.')
                // The live Firestore listener usually arrives first. Keep the
                // confirmed version if its notification is still in transit.
                const latest=byId('tasks',task.id)
                if(session.status==='authorized'&&session.email===email&&latest&&latest.version<saved.version){
                  state={...state,tasks:state.tasks.map(entry=>entry.id===task.id?{...entry,...saved}:entry)}
                }
              }catch{
                checkbox.checked=item.done
              }finally{
                pmChecklistSaving.delete(task.id)
                if(currentView==='board')render()
              }
            }
          })
          list.append(node('li',{},node('label',{
            style:'display:flex;align-items:flex-start;gap:6px;font-size:11px;line-height:1.4;min-width:0;cursor:pointer'
          },[
            control,
            node('span',{
              text:item.text,
              style:'min-width:0;overflow-wrap:anywhere;'+(item.done?'text-decoration:line-through;color:var(--pm-muted);':'')
            })
          ])))
        }
        card.append(node('div',{
          class:'pm-kanban-checklist',
          style:'margin-top:8px;padding-top:8px;border-top:1px solid var(--pm-border)'
        },[heading,list]))
      }
      card.append(pmGroup('div','pm-kanban-card-foot',[
        pmText('span','pm-team-tag',task.team||pmPriorityLabel(task.priority)),pmAvatarFor(task)
      ]))
      stack.append(card)
    }
    if(!items.length)stack.append(pmText('p','pm-kanban-empty','Nenhuma demanda nesta coluna.'))
    const add=pmCreationButton('task',async()=>{
      if(!requirePlan())return
      const defaults={...group.defaults}
      if(boardGrouping==='status'){
        const planId=selectedPlan()||activePlans()[0]?.id
        let bucket=group.id==='review'?pmReviewBucket(planId):standardBucket(planId,group.id)
        if(group.id==='review'&&!bucket){
          try{
            bucket=await action(()=>save('buckets',{id:newId(),planId,name:'Em Revisão',order:40}))
            if(!state.buckets.some(item=>item.id===bucket.id))state.buckets.push(bucket)
          }catch{return}
        }
        Object.assign(defaults,{planId,bucketId:bucket?.id||''})
      }
      pmNewTask('',defaults)
    },'Adicionar demanda')
    add.className='pm-kanban-add pm-create-button'
    add.replaceChildren(pmText('span','pm-kanban-add-plus','+'),pmText('span','','Adicionar demanda'))
    add.setAttribute('aria-label','Adicionar demanda em '+group.label)
    col.append(add,stack)
    col.addEventListener('dragover',e=>{e.preventDefault();col.classList.add('pm-drag-over')})
    col.addEventListener('dragleave',e=>{if(!col.contains(e.relatedTarget))col.classList.remove('pm-drag-over')})
    col.addEventListener('drop',async e=>{
      e.preventDefault();col.classList.remove('pm-drag-over')
      if(boardGrouping==='dueDate')return notice('Para mudar o prazo, abra a demanda e edite sua data.')
      const task=byId('tasks',e.dataTransfer?.getData('text/plain')||draggedTask)
      if(task)try{
        await action(async()=>{
          if(boardGrouping==='status')return pmMoveTo(task,group.id)
          const next=moveBoardTask(task,boardGrouping,group,{plans:state.plans,buckets:state.buckets,tasks:state.tasks,fromGroup:draggedTaskGroup})
          const errors=validateTask(next,state.tasks)
          if(errors.length)throw new Error(errors.join(' '))
          return save('tasks',next)
        },'Demanda movida.')
      }catch{}
    })
    board.append(col)
  }
  if(filterbar.children.length)content.append(filterbar)
  if(boardGrouping==='dueDate')content.append(pmText('p','pm-board-note','Para mudar um prazo, abra a demanda e altere a data de conclusão.'))
  if(boardGrouping==='assignee')content.append(pmText('p','pm-board-note','Demandas com mais de um responsável aparecem na coluna de cada pessoa.'))
  content.append(board)
}
let pmGanttResizeDraw=null
window.addEventListener('resize',()=>pmGanttResizeDraw?.())
let pmGanttShowAllLinks=false
let pmGanttSelectedTaskId=''
function pmGanttView(content,tasks){
  const start=pmWeekStart(pmGanttCursor)
  const dates=Array.from({length:35},(_,i)=>addDays(start,i))
  const end=dates[dates.length-1]
  const shown=tasks.filter(task=>{
    if(!task.startDate&&!task.dueDate)return false
    const a=task.startDate||task.dueDate
    const b=task.dueDate||task.startDate
    return a<=end&&b>=start
  })
  const sorted=shown.slice().sort((a,b)=>
    (a.startDate||a.dueDate).localeCompare(b.startDate||b.dueDate)||
    (a.dueDate||'').localeCompare(b.dueDate||'')||
    a.title.localeCompare(b.title,'pt-BR'))
  // A ocorrência original mantém seus IDs mesmo se for reaberta.
  // Em demandas geradas, resolver a dependência pela data do ciclo.
  const resolved=resolveGanttDependencies(liveTasks(),sorted)
  const dependencyLinks=resolved.links
  const linkedIds=new Set(dependencyLinks.flatMap(link=>[link.from,link.to]))
  const layout=pmGroup('div','pm-gantt-view')
  const left=pmGroup('div','pm-gantt-outline',[
    pmGroup('h3','',[pmText('span','','Planos'),pmText('small','','Etapas e demandas')])
  ])
  const right=pmGroup('div','pm-gantt-chart')
  const bars=new Map()
  const datesRow=pmGroup('div','pm-gantt-dates')
  for(const date of dates){
    datesRow.append(pmText('span','pm-gantt-date'+
      (pmDayName(date)==='Dom'?' pm-gantt-sunday':''),
      String(Number(date.slice(-2)))))
  }

  const toolbar=pmGroup('div','pm-gantt-toolbar')
  const month=pmText('span','pm-gantt-month',pmShort(start,{month:'long',timeZone:'UTC'}))
  const controls=pmGroup('div','pm-gantt-toolbar-actions')
  const linkCount=pmText('span','pm-gantt-link-count',
    dependencyLinks.length+(dependencyLinks.length===1?' ligação':' ligações')+' neste período')
  controls.append(linkCount)
  if(dependencyLinks.length>6){
    const toggle=pmButton(pmGanttShowAllLinks?'Mostrar apenas em foco':'Exibir todas',
      ()=>{pmGanttShowAllLinks=!pmGanttShowAllLinks;render()},
      'pm-gantt-toggle')
    toggle.setAttribute('aria-pressed',String(pmGanttShowAllLinks))
    toggle.title=pmGanttShowAllLinks
      ? 'Ocultar conexões extras para evitar sobreposição'
      : 'Exibir todas as dependências simultaneamente'
    controls.append(toggle)
  }
  controls.append(pmPager('gantt'))
  toolbar.append(month,controls)
  right.append(toolbar,datesRow)

  let hoveredId=''
  const focusButtons=new Map()
  const updateFocus=(id)=>{
    pmGanttSelectedTaskId=pmGanttSelectedTaskId===id?'':id
    drawGanttLinks()
  }
  const insertHeader=(title,kind)=>{
    left.append(pmText('h4',kind==='plan'?'pm-gantt-plan':'pm-gantt-bucket',title))
    right.append(pmGroup('div',kind==='plan'?'pm-gantt-plan-row':'pm-gantt-bucket-row'))
  }
  const insertTask=task=>{
    const item=pmGroup('div','pm-gantt-item')
    const copy=pmGroup('div','pm-gantt-task-copy')
    const occurrenceSuffix=taskRecurrence(task)||task.routineId
      ? ' · '+(task.dueDate?formatDate(task.dueDate):'sem prazo'):''
    const title=pmButton(task.title+occurrenceSuffix,()=>openTask(task),'pm-gantt-label')
    title.title=task.title+occurrenceSuffix
    title.addEventListener('mouseenter',()=>{hoveredId=task.id;drawGanttLinks()})
    title.addEventListener('mouseleave',()=>{hoveredId='';drawGanttLinks()})
    title.addEventListener('focus',()=>{hoveredId=task.id;drawGanttLinks()})
    title.addEventListener('blur',()=>{hoveredId='';drawGanttLinks()})
    const assignees=(task.assignees||[])
      .map(person=>person.name||person.email).filter(Boolean)
    const names=assignees.length
      ? assignees.slice(0,2).join(' · ')+(assignees.length>2?' +'+(assignees.length-2):'')
      : 'Sem responsável'
    const owner=pmText('span','pm-gantt-assignees','Responsável: '+names)
    owner.title=assignees.length?assignees.join(', '):'Sem responsável atribuído'
    copy.append(title,owner)
    item.append(copy)
    if(linkedIds.has(task.id)){
      const pin=pmButton('↗',()=>updateFocus(task.id),'pm-gantt-focus')
      pin.setAttribute('aria-label','Destacar dependências de '+task.title)
      pin.title='Mostrar dependências de '+task.title
      focusButtons.set(task.id,pin)
      item.append(pin)
    }
    left.append(item)
    const row=pmGroup('div','pm-gantt-row')
    const a=task.startDate||task.dueDate
    const b=task.dueDate||task.startDate
    const first=Math.max(0,dayDiff(start,a)),last=Math.min(34,dayDiff(start,b))
    if(last>=first){
      const bar=pmButton('',()=>openTask(task),
        'pm-gantt-bar'+(task.status==='done'?' pm-gantt-done':''))
      bar.style.left=(first/35*100)+'%'
      bar.style.width=(Math.max(1,last-first+1)/35*100)+'%'
      bar.title=task.title+' · '+formatDate(a)+' a '+formatDate(b)+' · Responsável: '+(assignees.join(', ')||'Não atribuído')
      bar.setAttribute('aria-label',bar.title)
      bar.addEventListener('mouseenter',()=>{hoveredId=task.id;drawGanttLinks()})
      bar.addEventListener('mouseleave',()=>{hoveredId='';drawGanttLinks()})
      bar.addEventListener('focus',()=>{hoveredId=task.id;drawGanttLinks()})
      bar.addEventListener('blur',()=>{hoveredId='';drawGanttLinks()})
      row.append(bar)
      bars.set(task.id,{task,bar,row})
    }
    right.append(row)
  }
  const planIds=[...new Set(sorted.map(task=>task.planId))]
  if(!planIds.length){
    left.append(pmText('p','pm-muted','Nenhuma demanda com prazo neste período.'))
  }else{
    for(const planId of planIds){
      insertHeader(planName(planId),'plan')
      const entries=sorted.filter(task=>task.planId===planId)
      const buckets=state.buckets.filter(bucket=>bucket.planId===planId&&!bucket.deleted)
        .sort((a,b)=>a.order-b.order)
      const keys=[...new Set(entries.map(task=>task.bucketId||''))]
        .sort((a,b)=>{
          const ai=buckets.findIndex(bucket=>bucket.id===a)
          const bi=buckets.findIndex(bucket=>bucket.id===b)
          return (ai<0?10000:ai)-(bi<0?10000:bi)
        })
      for(const bucketId of keys){
        const bucket=buckets.find(item=>item.id===bucketId)
        insertHeader(bucket?.name||'Outras demandas','bucket')
        for(const task of entries.filter(item=>(item.bucketId||'')===bucketId))insertTask(task)
      }
    }
  }
  layout.append(left,right)
  content.append(layout)
  if(dependencyLinks.length>6&&!pmGanttShowAllLinks){
    content.append(pmText('p','pm-gantt-help',
      'Para evitar linhas sobrepostas, as dependências aparecem em foco. Passe o mouse sobre uma barra ou use ↗ ao lado da demanda para destacar suas conexões.'))
  }
  if(resolved.missing.length){
    content.append(pmText('p','pm-gantt-help pm-gantt-unresolved',
      resolved.missing.length+' dependência(s) ainda sem ocorrência correspondente. As setas não foram ligadas a tarefas de outras datas.'))
  }

  function drawGanttLinks(){
    if(!right.isConnected)return
    right.querySelector('.pm-gantt-dependencies')?.remove()
    const width=right.scrollWidth
    const height=right.scrollHeight
    if(!width||!height)return
    // Medir tudo relativo ao mesmo contêiner corrige desalinhamentos
    // provocados por barras, cabeçalhos e rolagem horizontal.
    const chartBounds=right.getBoundingClientRect()
    const nodes=[...bars.values()].map(({task,bar})=>{
      const bounds=bar.getBoundingClientRect()
      return {
        id:task.id,title:task.title+' ('+formatDate(task.dueDate)+')',
        left:bounds.left-chartBounds.left,right:bounds.right-chartBounds.left,
        y:(bounds.top+bounds.bottom)/2-chartBounds.top
      }
    })
    const id=hoveredId||
      (bars.has(pmGanttSelectedTaskId)?pmGanttSelectedTaskId:'')||
      (dependencyLinks.length>6?dependencyLinks[0]?.to:'')
    for(const [taskId,pin] of focusButtons){
      pin.setAttribute('aria-pressed',String(taskId===id))
    }
    for(const [taskId,entry] of bars){
      entry.bar.classList.toggle('pm-gantt-bar-focused',taskId===id)
    }
    const result=ganttLinkRoutes(nodes,dependencyLinks,{
      width,focusedId:id,showAll:pmGanttShowAllLinks
    })
    if(!result.routes.length)return
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg')
    svg.setAttribute('class','pm-gantt-dependencies')
    svg.setAttribute('width',String(width))
    svg.setAttribute('height',String(height))
    svg.setAttribute('viewBox','0 0 '+width+' '+height)
    svg.setAttribute('aria-hidden','true')
    const defs=document.createElementNS(ns,'defs')
    const marker=document.createElementNS(ns,'marker')
    marker.setAttribute('id','pm-gantt-arrow-clean')
    marker.setAttribute('markerWidth','7')
    marker.setAttribute('markerHeight','7')
    marker.setAttribute('refX','6')
    marker.setAttribute('refY','3.5')
    marker.setAttribute('orient','auto')
    const arrow=document.createElementNS(ns,'path')
    arrow.setAttribute('d','M0 0 L7 3.5 L0 7 Z')
    marker.append(arrow)
    defs.append(marker)
    svg.append(defs)
    const addRoute=(route,bundle=false)=>{
      const path=document.createElementNS(ns,'path')
      path.setAttribute('d',route.d)
      path.setAttribute('class',
        'pm-gantt-link'+(bundle?' is-trunk':'')+
        (route.bundled?' is-branch':'')+
        (route.active?' is-active':'')+
        (id&&!route.active?' is-muted':'')+
        (route.backward?' is-backward':''))
      if(route.markerEnd!==false)path.setAttribute('marker-end','url(#pm-gantt-arrow-clean)')
      const caption=document.createElementNS(ns,'title')
      caption.textContent=route.title
      path.append(caption)
      svg.append(path)
    }
    for(const route of result.routes)addRoute(route)
    for(const bundle of result.bundles||[]){
      // Dois caminhos separados: um tronco sem ponta e uma saída com
      // UMA única ponta em direção à demanda dependente.
      addRoute({...bundle,d:bundle.trunk,markerEnd:false},true)
      addRoute({...bundle,d:bundle.exit,markerEnd:true},true)
    }
    right.append(svg)
  }
  requestAnimationFrame(drawGanttLinks)
  pmGanttResizeDraw=drawGanttLinks
}
function pmSundayView(content,tasks){
  const day=pmSunday(pmSundayCursor),dates=Array.from({length:7},(_,i)=>addDays(day,-6+i))
  const events=pmEvents(day)
  const event=events.find(e=>/culto|domingo|celebra/i.test(e.title))||events[0]
  const eventIds=new Set(events.flatMap(event=>event.groupedEventIds || [event.id]))
  const work=tasks.filter(task=>dates.includes(task.dueDate||task.startDate)||eventIds.has(task.eventId))
  const pending=work.filter(task=>task.status!=='done')
  const done=work.filter(task=>task.status==='done').length
  const percent=work.length?Math.round(done/work.length*100):0
  const aside=pmGroup('aside','pm-sunday-navigation')
  for(const [id,name,symbol] of [['overview','Visão Geral','calendar'],['liturgia','Liturgia','church'],['equipes','Equipes','team'],['recursos','Recursos','resource'],['checklist','Check-list','checklist']]){
    const b=pmButton('',()=>{pmSundayTab=id;render()},'pm-sunday-navitem')
    b.append(pmIcon(symbol),pmText('span','',name))
    b.setAttribute('aria-pressed',String(pmSundayTab===id));aside.append(b)
  }
  const main=pmGroup('div','pm-sunday-main')
  if(pmSundayTab==='overview'){
    const hero=pmGroup('div','pm-sunday-hero',[
      pmGroup('span','pm-hero-overline',[pmIcon('church')]),
      pmText('strong','pm-hero-date',event?.title||'Cultos e celebrações'),
      pmGroup('div','pm-hero-events',events.length?events.map(pmEventLine):[pmText('span','','Sem eventos oficiais para esta data')])
    ])
    const ring=pmGroup('div','pm-sunday-progress',[
      pmText('strong','','Preparação'),
      pmGroup('div','pm-progress-ring',[pmText('strong','',percent+'%')]),
      pmText('small','',done+' de '+work.length+' demandas concluídas')
    ])
    ring.querySelector('.pm-progress-ring').style.setProperty('--progress',percent+'%')
    const pend=pmGroup('div','pm-sunday-pending',[pmText('strong','','Pendências ('+pending.length+')')])
    if(!pending.length)pend.append(pmText('p','pm-muted','Nenhuma pendência com prazo nesta semana.'))
    for(const task of pending.slice(0,5)){
      const item=pmButton('',()=>openTask(task),'pm-pending-item')
      item.append(pmText('span','pm-aside-check',''),pmText('strong','',task.title),pmText('small','',task.dueDate?'Até '+pmShort(task.dueDate):'Sem prazo'))
      pend.append(item)
    }
    main.append(pmGroup('div','pm-sunday-overview-top',[hero,ring,pend]))
    const teamsView=pmGroup('section','pm-sunday-teams',[pmText('h3','pm-section-title','Equipes relacionadas')])
    const groups=[...new Set(work.map(task=>task.team||'Sem equipe'))]
    const tiles=pmGroup('div','pm-sunday-team-grid')
    for(const group of groups){
      const groupTasks=work.filter(t=>(t.team||'Sem equipe')===group)
      const people=new Set(groupTasks.flatMap(t=>(t.assignees||[]).map(p=>p.email||p.name).filter(Boolean)))
      tiles.append(pmGroup('div','pm-team-tile',[pmGroup('span','pm-team-icon',[pmTeamIcon(group)]),pmGroup('div','',[pmText('strong','',group),pmText('small','',people.size+' responsáveis em demandas')])]))
    }
    if(!groups.length)tiles.append(pmText('p','pm-muted','As equipes aparecerão quando houver demandas vinculadas.'))
    teamsView.append(tiles);main.append(teamsView)
  } else {
    const title={liturgia:'Liturgia',equipes:'Equipes do domingo',recursos:'Recursos e preparativos',checklist:'Check-list da semana'}[pmSundayTab]
    const box=pmGroup('section','pm-sunday-detail',[pmText('h3','pm-section-title',title)])
    let shown=work
    if(pmSundayTab==='liturgia')shown=work.filter(t=>/liturg|celebra/i.test(t.team+' '+t.title))
    if(pmSundayTab==='recursos')shown=work.filter(t=>/técnic|mídia|som|proje|recurso|material|equipamento|infra/i.test(t.team+' '+t.title))
    if(pmSundayTab==='equipes'){
      const grouped=pmGroup('div','pm-sunday-team-grid')
      for(const team of [...new Set(work.map(t=>t.team||'Sem equipe'))]){
        const subset=work.filter(t=>(t.team||'Sem equipe')===team)
        grouped.append(pmGroup('div','pm-team-tile',[pmText('strong','',team),pmText('small','',subset.length+' demanda(s)')]))
      }
      box.append(grouped)
    }else{
      if(!shown.length)box.append(pmText('p','pm-muted','Nenhuma demanda cadastrada nesta seção para a semana selecionada.'))
      for(const task of shown)box.append(pmTaskButton(task))
    }
    main.append(box)
  }
  const sundayHeader=pmHeader('',pmShort(day,{day:'numeric',month:'long',timeZone:'UTC'}),'',[
    pmPager('sunday'),
    pmButton('Selecionar data',()=>{
      calendarDate=day
      selectedCalendarDay=day
      calendarMode='month'
      changeView('calendar-all')
    },'pm-light-button')
  ])
  main.prepend(sundayHeader)
  content.append(pmGroup('div','pm-sunday-layout',[aside,main]))
}
function pmTeamsView(content,tasks){
  const groups=plannerTeamNames()
  const cards=pmGroup('div','pm-teams-view')
  for(const group of groups){
    const members=tasks.filter(task=>normalizedTeamName(task.team)===normalizedTeamName(group))
    const people=[...new Set(members.flatMap(task=>(task.assignees||[])
      .map(person=>person.name||person.email).filter(Boolean)))]
    const done=members.filter(task=>task.status==='done').length
    const icon=pmGroup('span','pm-team-card-icon',[pmTeamIcon(group)])
    const card=pmGroup('article','pm-team-card',[
      pmGroup('div','pm-team-card-top',[
        icon,pmText('h3','',group),
        pmButton('',()=>openTeamEditor(group),'pm-team-edit-icon')
      ]),
      pmGroup('div','pm-team-stats',[
        pmText('strong','',String(members.length)),
        pmText('span','','demandas'),
        pmText('small','',done+' concluída(s)')
      ]),
      pmGroup('div','pm-team-members',people.length
        ?people.map(name=>pmText('span','pm-team-tag',name))
        :[pmText('span','pm-muted','Sem responsáveis atribuídos')]),
      pmButton('Ver demandas  →',()=>{
        $('team-filter').value=group
        changeView('list',{preserveFilters:true})
      },'pm-text-link')
    ])
    const edit=card.querySelector('.pm-team-edit-icon')
    edit.append(pmIcon('document'))
    edit.setAttribute('aria-label','Personalizar ícone de '+group)
    edit.title='Personalizar ícone'
    cards.append(card)
  }
  const create=pmButton('',()=>openTeamEditor(),'pm-primary-button pm-create-button pm-create-team')
  create.append(pmIcon('team'),pmText('span','','Nova equipe'))
  content.append(pmHeader('Pessoas e responsabilidades','Equipes',
    groups.length+' equipes',[create]),cards)
}
// Momentos e datas do calendário cristão/presbiteriano, sem alterar a agenda oficial.
function pmEasterDate(year) {
  // Cálculo gregoriano; usado apenas para a identidade visual de Páscoa.
  const a=year%19,b=Math.floor(year/100),c=year%100
  const d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25)
  const g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30
  const i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k+7)%7
  const m=Math.floor((a+11*h+22*l)/451)
  const month=Math.floor((h+l-7*m+114)/31)
  const day=(h+l-7*m+114)%31+1
  return String(year)+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0')
}
// Todas as 12 aquarelas estão publicadas. Maio preserva a imagem original da IPCVT.
const pmWatercolorReady = new Set([6,7,8,9,10,11,12]);
function pmHomeSeason(date) {
  const month=selectedHomeImageMonth(Number(date.slice(5,7)),session.email)
  const themes={
    1:['Oração e recomeços','Uma nova etapa para servir com propósito.','worship','mission'],
    2:['Comunidade e cuidado','Cada pessoa importa no trabalho da igreja.','mission','worship'],
    3:['Ensino e fé','A Palavra orienta cada passo do nosso serviço.','reformation','worship'],
    4:['Esperança e renovação','Planejar também é preparar espaço para florescer.','easter','worship'],
    5:['Música e serviço','Talentos diferentes, um mesmo propósito.','worship','mission'],
    6:['Comunhão e Palavra','O serviço cotidiano também constrói comunidade.','mission','reformation'],
    7:['Cuidado e gratidão','Pequenos gestos sustentam grandes projetos.','worship','mission'],
    8:['Missões e Presbiterianismo','Servir à igreja é também olhar para além dela.','mission','worship'],
    9:['Discipulado e ensino','Organizar hoje para cultivar o amanhã.','reformation','mission'],
    10:['Reforma e Palavra','Fé, serviço e renovação contínua.','reformation','worship'],
    11:['Gratidão e serviço','O trabalho de cada pessoa faz parte da missão.','mission','worship'],
    12:['Natal e esperança','Tempo de acolher, celebrar e cuidar.','advent','worship']
  }
  // Primeira série aprovada de aquarelas: uma imagem por mês,
  // sem alternar assuntos dentro do mesmo banner.
  const watercolors={
    1:['Semana de Oração','Em família, começamos o ano em oração e gratidão.','planner-month-01-hd.avif'],
    2:['Homem e Mulher Presbiterianos','Homens e mulheres unidos no cuidado com a igreja.','planner-month-02-hd.avif'],
    3:['Protestantismo no Brasil','Uma história de fé, Palavra e compromisso.','planner-month-03-hd.avif'],
    4:['Páscoa','Cristo ressuscitou. Nossa esperança se renova.','planner-month-04-hd.avif'],
    5:['Aniversário da IPCVT','Uma história de fé e comunhão em nossa igreja.','planner-month-05.avif'],
    6:['Palavra de Deus','A Palavra de Deus ilumina a fé e orienta nosso serviço.','planner-month-06-hd.avif'],
    7:['Serviço Diaconal','Servimos ao próximo com amor, compaixão e dignidade.','planner-month-07-hd.avif'],
    8:['Presbiterianismo Nacional e Missões','A fé reformada leva esperança ao Brasil e ao mundo.','planner-month-08-hd.avif'],
    9:['Educação Cristã e Escola Dominical','Aprendemos e crescemos juntos na Palavra de Deus.','planner-month-09-hd.avif'],
    10:['Reforma Protestante','Sempre reformados pela Palavra de Deus.','planner-month-10-hd.avif'],
    11:['Ação de Graças','Gratidão pelas bênçãos e pelo cuidado de Deus.','planner-month-11-hd.avif'],
    12:['Natal','Celebramos o nascimento do nosso Salvador.','planner-month-12-hd.avif']
  }
  if(watercolors[month] && (month<=5 || pmWatercolorReady.has(month))){
    const [label,message,picture]=watercolors[month]
    // A Páscoa em ano diferente continua representada no mês escolhido
    // até que sejam ativadas as artes especiais de datas móveis.
    return {label,message,images:[picture]}
  }
  const item=themes[month]
  return {label:item[0],message:item[1],images:[item[2],item[3],month===12?'mission':month===10?'mission':'reformation']}
}
function pmHomeCalendarLink(date,mode) {
  calendarDate=date
  selectedCalendarDay=date
  calendarMode=mode
  changeView('calendar-all')
}
function pmTodayView(content) {
  const today=todayISO()
  const mine=liveTasks().filter(pmIsMine)
  const due=mine.filter(t=>t.status!=='done'&&t.dueDate===today)
  const late=mine.filter(t=>isOverdue(t,today))
  const done=mine.filter(t=>t.status==='done'&&t.dueDate===today)
  const upcoming=mine.filter(t=>t.status!=='done'&&t.dueDate>today&&t.dueDate<=addDays(today,7))
    .sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).slice(0,4)
  const events=displayCalendarEvents(liveEvents().filter(event=>event.status!=='cancelled'&&event.startDate&&event.endDate))
  const dayEvents=events.filter(event=>event.startDate<=today&&event.endDate>=today)
  const weekStart=pmWeekStart(today),weekEnd=addDays(weekStart,6)
  const weekEvents=events.filter(event=>event.startDate<=weekEnd&&event.endDate>=weekStart)
  const monthStart=today.slice(0,7)+'-01'
  const monthEnd=new Date(Date.UTC(Number(today.slice(0,4)),Number(today.slice(5,7)),0,12)).toISOString().slice(0,10)
  const monthEvents=events.filter(event=>event.startDate<=monthEnd&&event.endDate>=monthStart)
  const nextEvents=events.filter(event=>event.endDate>=today&&event.startDate<=addDays(today,30))
    .sort((a,b)=>a.startDate.localeCompare(b.startDate)||
      (a.startAt||'').localeCompare(b.startAt||'')||a.title.localeCompare(b.title,'pt-BR')).slice(0,7)
  const season=pmHomeSeason(today)

  // Aquarela própria nos meses aprovados (jan–mai); para os demais
  // mantemos temporariamente as imagens vetoriais já publicadas.
  const hero=pmGroup('section','pm-home-hero')
  if(season.images.length===1&&/\.(webp|avif)$/.test(season.images[0])){
    hero.classList.add('pm-home-hero-watercolor')
  }
  const pictures=pmGroup('div','pm-home-pictures')
  pictures.setAttribute('aria-hidden','true')
  for(const picture of season.images){
    const layer=pmGroup('span','pm-home-picture')
    layer.style.backgroundImage=/\.(webp|avif)$/.test(picture)
      ? 'url("planner-month-art/'+picture+'")'
      : 'url("planner-hero-'+picture+'.svg")'
    pictures.append(layer)
  }
  const heroCopy=pmGroup('div','pm-home-hero-copy',[
    pmText('span','pm-home-eyebrow','PLANNER IPCVT  ·  '+season.label.toLocaleUpperCase('pt-BR')),
    pmText('h2','pm-home-title','Meu dia'),
    pmText('p','pm-home-message',season.message),
    pmText('span','pm-home-date',pmShort(today,{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}))
  ])
  const heroActions=pmGroup('div','pm-home-hero-actions',[
    pmCreationButton('task',()=>pmNewTask()),
    pmButton('Ver calendário',()=>pmHomeCalendarLink(today,'week'),'pm-home-hero-calendar')
  ])
  heroCopy.append(heroActions)
  hero.append(pictures,heroCopy)
  content.append(hero)

  const left=pmGroup('div','pm-home-main')
  left.append(pmGroup('div','pm-today-stats',[
    pmGroup('div','pm-today-stat',[pmIcon('checklist'),pmGroup('div','',[
      pmText('strong','',String(due.length)),pmText('span','','Para hoje')])]),
    pmGroup('div','pm-today-stat'+(late.length?' pm-today-danger':''),[pmIcon('clock'),pmGroup('div','',[
      pmText('strong','',String(late.length)),pmText('span','','Atrasadas')])]),
    pmGroup('div','pm-today-stat',[pmIcon('circle'),pmGroup('div','',[
      pmText('strong','',String(done.length)),pmText('span','','Concluídas hoje')])])
  ]))
  const work=pmGroup('section','pm-today-card pm-home-work',[
    pmGroup('div','pm-home-panel-heading',[
      pmText('span','pm-home-panel-kicker','SUAS PRIORIDADES'),
      pmText('h3','','O que precisa de atenção')
    ])
  ])
  for(const [label,items] of [['Para hoje',due],['Atrasadas',late]]){
    if(!items.length)continue
    work.append(pmText('h4','pm-today-section-title',label))
    for(const task of items){
      const checkbox=node('input',{type:'checkbox','aria-label':'Concluir '+task.title,
        onChange:async e=>{try{await pmComplete(task,e.target.checked)}catch{e.target.checked=false}}})
      work.append(pmGroup('div','pm-today-task',[
        checkbox,
        pmGroup('div','pm-today-task-content',[
          pmButton(task.title,()=>openTask(task),'pm-table-task'),
          pmText('span','',planName(task.planId)+' · '+(task.team||'Sem equipe'))
        ]),
        pmText('span','pm-priority-chip pm-priority-'+(task.priority||'normal'),pmPriorityLabel(task.priority))
      ]))
    }
  }
  if(!due.length&&!late.length)
    work.append(pmText('p','pm-home-all-clear','Tudo em dia! Nenhuma entrega sua vence hoje e não há pendências atrasadas.'))
  work.append(pmButton('Ver todas as minhas tarefas',()=>{pmDemandTab='mine';changeView('list')},'pm-text-link'))
  left.append(work)
  if(upcoming.length){
    const next=pmGroup('section','pm-today-card pm-home-upcoming',[
      pmGroup('div','pm-home-panel-heading',[
        pmText('span','pm-home-panel-kicker','PRÓXIMAS ENTREGAS'),
        pmText('h3','','Nos próximos 7 dias')
      ])
    ])
    for(const task of upcoming){
      const item=pmButton('',()=>openTask(task),'pm-home-upcoming-item')
      item.append(pmText('span','pm-home-upcoming-date',pmShort(task.dueDate)),
        pmGroup('span','pm-home-upcoming-copy',[
          pmText('strong','',task.title),pmText('small','',planName(task.planId))
        ]))
      next.append(item)
    }
    left.append(next)
  }
  const aside=pmGroup('aside','pm-home-aside')
  const periods=pmGroup('section','pm-today-card pm-home-periods',[
    pmGroup('div','pm-home-panel-heading',[
      pmText('span','pm-home-panel-kicker','CALENDÁRIO DA IGREJA'),
      pmText('h3','','Panorama dos eventos')
    ])
  ])
  for(const [label,count,period,mode,date] of [
    ['Hoje',dayEvents.length,pmShort(today,{day:'numeric',month:'short',timeZone:'UTC'}),'week',today],
    ['Nesta semana',weekEvents.length,pmShort(weekStart,{day:'numeric',month:'short',timeZone:'UTC'})+' – '+pmShort(weekEnd,{day:'numeric',month:'short',timeZone:'UTC'}),'week',today],
    ['Neste mês',monthEvents.length,pmShort(today,{month:'long',year:'numeric',timeZone:'UTC'}),'month',today]
  ]){
    const tile=pmButton('',()=>pmHomeCalendarLink(date,mode),'pm-home-period')
    tile.append(pmGroup('span','pm-home-period-label',[
      pmText('strong','',label),pmText('small','',period)
    ]),pmGroup('span','pm-home-period-count',[
      pmText('strong','',String(count)),pmText('small','',count===1?'evento':'eventos')
    ]))
    periods.append(tile)
  }
  aside.append(periods)
  const agenda=pmGroup('section','pm-today-card pm-home-events',[
    pmGroup('div','pm-home-panel-heading',[
      pmText('span','pm-home-panel-kicker',officialCalendarName()),
      pmText('h3','','Próximos eventos')
    ])
  ])
  if(!nextEvents.length)agenda.append(pmText('p','pm-muted',
    calendarFetching?'Buscando eventos da agenda...':'Nenhum evento registrado nos próximos 30 dias.'))
  for(const event of nextEvents){
    const tile=pmButton('',()=>openEvent(event),'pm-home-event')
    const badge=pmGroup('span','pm-home-event-date',[
      pmText('strong','',event.startDate.slice(-2)),
      pmText('small','',pmShort(event.startDate,{month:'short',timeZone:'UTC'}))
    ])
    tile.append(badge,pmGroup('span','pm-home-event-copy',[
      pmText('strong','',event.title),pmText('small','',eventDateLabel(event))
    ]))
    agenda.append(tile)
  }
  agenda.append(pmButton('Abrir calendário completo',()=>pmHomeCalendarLink(today,'month'),'pm-text-link'))
  aside.append(agenda)
  content.append(pmGroup('div','pm-home-dashboard',[left,aside]))
}

function pmRenderMain(content,tasks){
  if(currentView==='reports')return renderPerformanceDashboard({
    content,tasks:liveTasks(),plans:activePlans(),events:liveEvents(),
    activities:activity,activityState,activityError,today:todayISO(),
    openTask,rerender:render,resolveDependencies:resolveGanttDependencies,
    recurrence:taskRecurrence,cycleConfigOf:planCycleConfig,taskFamilyOf:taskPlanFamily
  })
  if(currentView==='calendar-all')return calendarMode==='week'?pmWeekView(content,tasks):calendarMode==='year'?pmYearView(content,tasks):pmMonthView(content,tasks)
  if(currentView==='list')return pmDemandView(content,tasks)
  if(currentView==='board')return pmKanbanView(content,tasks)
  if(currentView==='gantt')return renderGanttWorkspace({
    content,tasks,allTasks:liveTasks(),plans:activePlans(),buckets:state.buckets,
    recurrence:taskRecurrence,openTask,resolveDependencies:resolveGanttDependencies,
    routeDependencies:ganttLinkRoutes,render,today:todayISO(),globalPlanId:selectedPlan(),progressOf:taskProgress,
    planCycleConfigOf:planCycleConfig,cycleForTask:cycleForPlanTask,
    cycleDateOf:pmPlanCycle,currentCycleDate:currentPlanCycle,nextCycleDate:nextPlanCycle,
    previousCycleDate:previousPlanCycle,
    setCycleDate:(id,date)=>pmPlanCycleSelected.set(id,date)
  })
  if(currentView==='sunday')return pmSundayView(content,tasks)
  if(currentView==='teams')return pmTeamsView(content,tasks)
  const legacy={home:pmTodayView,mine:renderMyDay,plans:renderPlans,events:renderEvents,calendar:renderCalendar,summary:renderSummary,integrations:renderIntegrations,routines:renderRoutines}
  return legacy[currentView](content,tasks)
}
function pmSetSession(next){
  const active=next.status==='authorized'
  document.body.classList.toggle('pm-active',active)
  const avatar=$('pm-avatar')
  if(avatar)avatar.textContent=pmInitials(next.name||next.email||'IP')
  if($('pm-account-name'))$('pm-account-name').textContent=next.name||next.email||''
}
$('pm-brand-home').addEventListener('click',()=>{clearTaskFilters();changeView('home')})
// Desktop: trilho compacto de ícones. Tablet e celular: gaveta existente.
const pmSidebarDesktop=window.matchMedia('(min-width: 1121px)')
const pmSidebarStorageKey='ipcv-planner-sidebar-collapsed'
try{
  document.body.classList.toggle('pm-sidebar-collapsed',
    window.localStorage.getItem(pmSidebarStorageKey)==='1')
}catch{}
function pmSyncSidebarToggle(){
  const desktop=pmSidebarDesktop.matches
  const expanded=desktop
    ?!document.body.classList.contains('pm-sidebar-collapsed')
    :document.body.classList.contains('pm-sidebar-open')
  const toggle=$('pm-sidebar-toggle')
  toggle.setAttribute('aria-expanded',String(expanded))
  toggle.setAttribute('aria-label',desktop
    ?(expanded?'Recolher barra lateral':'Expandir barra lateral')
    :(expanded?'Fechar navegação':'Abrir navegação'))
  toggle.title=toggle.getAttribute('aria-label')
}
function pmSidebarClose(){
  document.body.classList.remove('pm-sidebar-open')
  pmSyncSidebarToggle()
}
$('pm-sidebar-toggle').addEventListener('click',()=>{
  if(pmSidebarDesktop.matches){
    const collapsed=document.body.classList.toggle('pm-sidebar-collapsed')
    try{window.localStorage.setItem(pmSidebarStorageKey,collapsed?'1':'0')}catch{}
    // O Gantt recalcula a posição das setas ao ganhar largura útil.
    window.dispatchEvent(new Event('resize'))
  }else{
    document.body.classList.toggle('pm-sidebar-open')
  }
  pmSyncSidebarToggle()
})
if(pmSidebarDesktop.addEventListener){
  pmSidebarDesktop.addEventListener('change',()=>{document.body.classList.remove('pm-sidebar-open');pmSyncSidebarToggle()})
}else if(pmSidebarDesktop.addListener){
  pmSidebarDesktop.addListener(()=>{document.body.classList.remove('pm-sidebar-open');pmSyncSidebarToggle()})
}
for(const item of document.querySelectorAll('#pm-planner-sidebar .pm-side-link, #pm-planner-sidebar .nav-extras button')){
  item.title=item.textContent.trim()
}
$('nav-extras').querySelector('summary').title='Outras ferramentas'
$('pm-sidebar-theme').title='Alternar modo claro/escuro'
pmSyncSidebarToggle()
$('planner-app').querySelector('.planner-shell').addEventListener('transitionend',event=>{
  if(event.propertyName==='grid-template-columns'){
    // Reposiciona as conexões do Gantt quando a largura termina de mudar.
    window.dispatchEvent(new Event('resize'))
  }
})
$('pm-sidebar-close').addEventListener('click',pmSidebarClose)
$('pm-sidebar-backdrop').addEventListener('click',pmSidebarClose)
document.addEventListener('keydown',event=>{if(event.key==='Escape')pmSidebarClose()})
function pmSyncThemeButton(){
  const dark=document.documentElement.dataset.theme==='dark'
  const button=$('pm-sidebar-theme')
  $('pm-sidebar-theme-label').textContent=dark?'Modo claro':'Modo escuro'
  button.setAttribute('aria-label',dark?'Ativar modo claro':'Ativar modo escuro')
  button.title=dark?'Ativar modo claro':'Ativar modo escuro'
  const moon=button.querySelector('.pm-theme-moon')
  const sun=button.querySelector('.pm-theme-sun')
  if(moon)moon.hidden=dark
  if(sun)sun.hidden=!dark
}
$('pm-sidebar-theme').addEventListener('click',()=>{$('theme-toggle').click();pmSyncThemeButton()})
$('theme-toggle').addEventListener('click',()=>pmSyncThemeButton())
pmSyncThemeButton()
$('pm-notifications').addEventListener('click',()=>$('planner-notifications-button').click())
$('pm-theme').addEventListener('click',()=>{$('theme-toggle').click();$('pm-more').open=false})
setupHomeImageSettings({
  getEmail:()=>session.email,
  onApply:(showHome=false)=>{
    if(session.status!=='authorized')return
    if(showHome&&currentView!=='home')changeView('home')
    else render()
  }
})
$('pm-logout').addEventListener('click',()=>$('logout-button').click())

function render() {
  if (session.status !== 'authorized') return
  calendarEventsByDate = null
  document.querySelectorAll('[data-calendar-source-name]').forEach(label => { label.textContent = officialCalendarName() })
  document.body.classList.toggle('pm-gantt-active',currentView==='gantt')
  refreshFilters()
  const selected = activePlans().find(plan => plan.id === selectedPlan())
  const withinPlan = !!selected && taskViews.has(currentView) && currentView !== 'calendar-all' && currentView !== 'gantt'
  const sidebarPlans = $('sidebar-plan-list')
  sidebarPlans.replaceChildren(...activePlans().filter(pmIsMyPlan).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(plan => {
    const entry = button(plan.name, () => openPlanBoard(plan.id), 'sidebar-plan-link')
    entry.title = plan.name
    entry.setAttribute('aria-current', withinPlan && selected.id === plan.id ? 'page' : 'false')
    return entry
  }))
  if(!sidebarPlans.children.length)sidebarPlans.append(node('span',{class:'sidebar-plan-empty',text:'Nenhum plano associado'}))
  $('search-filter').parentElement.querySelector('span').textContent = currentView === 'events' ? 'Buscar evento' : 'Buscar demanda'
  $('search-filter').placeholder = currentView === 'events' ? 'Encontre um evento pelo nome' : 'Nome, responsável ou equipe'
  const title = { home: 'Meu dia', mine: 'Minhas tarefas', plans: 'Meus planos', events: 'Agenda da igreja', board: 'Minhas tarefas', list: 'Minhas tarefas', calendar: 'Calendário', 'calendar-all': 'Calendário', gantt: 'Gantt', reports: 'Relatórios', sunday: 'Domingo', teams: 'Equipes', summary: 'Gráficos', integrations: 'Google Agenda', routines: 'Rotinas semanais' }[currentView]
  $('view-title').textContent = withinPlan ? selected.name : title
  $('view-title').parentElement.querySelector('.view-heading-note').textContent = withinPlan
    ? selected.description || 'Organize e acompanhe todas as tarefas deste plano.'
    : ({ home: 'O que você precisa acompanhar hoje.', mine: 'Suas tarefas, em todos os planos.', plans: 'Escolha um plano para começar a trabalhar.', events: 'Datas oficiais para consulta e referência das tarefas.', 'calendar-all': ({week:'Da preparação durante a semana ao culto de domingo, com ' + officialCalendarName() + ' como referência.',month:'Visualize os compromissos do mês, unindo ' + officialCalendarName() + ' às demandas.',year:'Acompanhe os eventos e as demandas ao longo do ano.'})[calendarMode], list: 'Todas as tarefas, de todos os planos.', integrations: 'Fonte oficial e sincronização do calendário.', routines: 'Demandas que se repetem semanalmente.' })[currentView] || ''
  document.querySelectorAll('[data-view]').forEach(control=>{
    const group=currentView==='board'?'list':currentView
    const view=control.dataset.view
    const correctMode=!control.dataset.calendarMode||control.dataset.calendarMode===calendarMode
    control.setAttribute('aria-pressed',String(view===group&&correctMode))
  })
  pmSyncThemeButton()
  $('plan-view-tabs').hidden = !withinPlan
  $('plan-filter').closest('label').style.display = withinPlan || currentView === 'gantt' ? 'none' : ''
  const filterVisible = currentView === 'events' || taskViews.has(currentView)
  $('workspace-filter-strip').hidden = !filterVisible
  $('advanced-filters').hidden = currentView === 'events'
  const filterCount = taskFilterIds.filter(id => (currentView !== 'gantt' || id !== 'plan-filter') && $(id).value).length
  $('filter-count').textContent = String(filterCount)
  $('filter-count').hidden = !filterCount
  $('clear-filters').hidden = !filterCount && !value('search-filter')
  const content = $('view-content')
  content.replaceChildren()
  if (!activePlans().length && ['calendar', 'summary'].includes(currentView)) {
    content.append(empty('Crie um plano para reunir suas demandas e acompanhar o andamento.'), button('Criar plano', () => openPlan(), 'button button-primary'))
    return
  }
  const tasks = visibleTasks({ignorePlan:currentView==='gantt'})
  if(selected&&planCycleConfig(selected.id)&&['board','list','calendar','summary'].includes(currentView)){
    content.append(pmPlanCycleBar(selected))
  }
  pmRenderMain(content,tasks)
}
function fillBucketSelect(select, planId, current = '') {
  setOptions(select, state.buckets.filter(bucket => bucket.planId === planId && !bucket.deleted).sort((a, b) => a.order - b.order).map(bucket => [bucket.id, bucket.name]), current, ['', 'Sem bucket'])
}
// Consulta somente leitura; o lápis abre o formulário original no mesmo diálogo.
function showTaskDetails(task){
  const dialog=$('task-dialog')
  let panel=$('pm-task-read-panel')
  if(!panel){
    panel=node('div',{id:'pm-task-read-panel',class:'pm-task-read-panel'})
    dialog.prepend(panel)
  }
  const current=liveTasks().find(item=>item.id===task.id)||task
  $('task-form').hidden=true
  panel.hidden=false
  dialog.classList.add('pm-task-existing-popup','pm-task-read-mode')
  dialog.setAttribute('aria-labelledby','pm-task-read-title')
  $('task-id').value=current.id||''
  const edit=button('',()=>{
    const latest=liveTasks().find(item=>item.id===current.id)
    if(!latest){
      feedback.textContent='Esta demanda não está mais disponível. Feche e atualize a tela.'
      return
    }
    openTask(latest,{},true)
  },'icon-button pm-task-read-edit')
  edit.title='Editar demanda'
  edit.setAttribute('aria-label','Editar demanda')
  const pencil=document.createElementNS('http://www.w3.org/2000/svg','svg')
  pencil.setAttribute('viewBox','0 0 24 24');pencil.setAttribute('aria-hidden','true')
  const pencilPath=document.createElementNS(pencil.namespaceURI,'path')
  pencilPath.setAttribute('d','M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z')
  pencilPath.setAttribute('fill','none');pencilPath.setAttribute('stroke','currentColor')
  pencilPath.setAttribute('stroke-width','1.8');pencilPath.setAttribute('stroke-linecap','round');pencilPath.setAttribute('stroke-linejoin','round')
  pencil.append(pencilPath);edit.append(pencil)
  const close=button('×',()=>dialog.close(),'icon-button')
  close.setAttribute('aria-label','Fechar demanda')
  const header=node('div',{class:'pm-task-read-header'},[
    node('div',{class:'pm-task-read-heading'},[
      pmText('p','pm-task-read-kicker','DEMANDA · '+planName(current.planId)),
      node('h2',{id:'pm-task-read-title',text:current.title||'Sem título'})
    ]),
    node('div',{class:'pm-task-read-actions'},[edit,close])
  ])
  const status=current.status==='done'?'Concluída':pmIsReview(current)?'Em revisão':labels[current.status]||'A fazer'
  const statusKind=current.status==='done'?'done':pmIsReview(current)?'review':current.status==='doing'?'doing':'todo'
  const dateLabel=date=>date?formatDate(date):'Não definida'
  const event=liveEvents().find(item=>item.id===current.eventId)
  const people=(current.assignees||[]).map(person=>person.name||person.email).filter(Boolean)
  const details=node('dl',{class:'pm-task-read-grid'})
  function field(label,content){
    details.append(node('div',{class:'pm-task-read-field'},[node('dt',{text:label}),node('dd',{},typeof content==='string'?content:content)]))
  }
  field('Situação',pmText('span','pm-task-read-status is-'+statusKind,status))
  field('Prioridade',pmText('span','pm-task-read-priority is-'+(current.priority||'normal'),pmPriorityLabel(current.priority)))
  field('Início',dateLabel(current.startDate))
  field('Entrega',pmText('span',isOverdue(current,todayISO())?'pm-task-read-overdue':'',dateLabel(current.dueDate)))
  field('Equipe',current.team||'Não definida')
  field('Responsáveis',people.join(' · ')||'Sem responsável')
  field('Plano',planName(current.planId))
  field('Coluna do quadro',current.bucketId?bucketName(current.bucketId):'Sem coluna')
  field('Evento-alvo',event?event.title+(event.startDate?' · '+dateLabel(event.startDate):''):current.eventId?'Evento indisponível':'Sem evento-alvo')
  field('Repetição',planCycleConfig(current.planId)?'Controlada pelo plano':taskRecurrence(current)?recurrenceLabel(current):'Não repetir')
  const sections=node('div',{class:'pm-task-read-sections'})
  function section(title,content){
    sections.append(node('section',{class:'pm-task-read-section'},[node('h3',{text:title}),content]))
  }
  section('Descrição',pmText('p','pm-task-read-description',current.description||'Sem descrição.'))
  const checklist=current.checklist||[]
  const completed=checklist.filter(item=>item.done).length
  const checkContent=node('div',{class:'pm-task-read-check-content'})
  if(checklist.length){
    const progress=node('progress',{max:checklist.length,value:completed,'aria-label':'Progresso do checklist'})
    checkContent.append(node('div',{class:'pm-task-read-progress'},[progress,pmText('small','',completed+'/'+checklist.length+' concluídos')]))
    checkContent.append(node('ul',{class:'pm-task-read-checklist'},checklist.map(item=>node('li',{class:item.done?'is-done':''},[
      node('span',{class:'pm-task-read-check-icon',text:item.done?'✓':'','aria-hidden':'true'}),
      node('span',{class:'pm-task-read-check-text',text:item.text||''}),
      node('span',{class:'field-visually-hidden',text:item.done?'Concluído':'Pendente'})
    ]))))
  }else checkContent.append(pmText('p','pm-muted','Nenhuma etapa cadastrada.'))
  section('Checklist',checkContent)
  section('Dependências',current.dependencyIds?.length?pmDependencyPanel(current,pmDependencyIndex([current]),'list'):pmText('p','pm-muted','Nenhuma dependência.'))
  const history=node('details',{id:'pm-task-read-history',class:'pm-task-read-history'})
  renderTaskActivity(history,current,activity,activityState)
  sections.append(history)
  const feedback=node('p',{class:'feedback pm-task-read-feedback',role:'status','aria-live':'polite',text:current.reviewRequired?current.reviewReason||'Esta demanda precisa de revisão.':''})
  const content=node('div',{class:'pm-task-read-body'},[details,sections,feedback])
  panel.replaceChildren(header,content)
  if(!dialog.open)dialog.showModal()
  content.scrollTop=0
  close.focus()
}
function openTask(task = null, defaults = {}, editExisting = false) {
  if (task && editExisting !== true) return showTaskDetails(task)
  if (!task && !requirePlan()) return
  const dialog=$('task-dialog')
  const readPanel=$('pm-task-read-panel')
  if(readPanel)readPanel.hidden=true
  $('task-form').hidden=false
  dialog.classList.remove('pm-task-read-mode')
  dialog.classList.toggle('pm-task-existing-popup',Boolean(task))
  dialog.setAttribute('aria-labelledby','task-dialog-title')
  $('task-form').reset()
  formWizards.task?.reset({ editing: Boolean(task) })
  $('task-feedback').textContent = ''
  if (task?.reviewRequired) $('task-feedback').textContent = task.reviewReason
  const current = task || { title: '', planId: defaults.planId || selectedPlan() || activePlans()[0]?.id, bucketId: defaults.bucketId || '', startDate: defaults.startDate || todayISO(), dueDate: defaults.dueDate || '', status: 'todo', priority: 'normal', dateMode: 'manual', ...defaults }
  if(!task&&!current.startDate)current.startDate=todayISO()
  $('task-dialog-title').textContent = task ? 'Editar demanda' : 'Nova demanda'
  $('task-id').value = current.id || ''
  $('task-dialog').dataset.version = current.version ?? ''
  $('task-title').value = current.title || ''
  setOptions($('task-plan'), activePlans().map(plan => [plan.id, plan.name]), current.planId)
  const firstBucket = state.buckets.filter(bucket => !bucket.deleted && bucket.planId === current.planId).sort((a, b) => a.order - b.order)[0]
  fillBucketSelect($('task-bucket'), current.planId, current.bucketId || (!task ? firstBucket?.id : ''))
  for (const [field, key] of [['task-team', 'team'], ['task-start', 'startDate'], ['task-due', 'dueDate'], ['task-description', 'description']]) $(field).value = current[key] || ''
  $('task-status').value = current.status
  $('task-priority').value = current.priority
  const repeat = taskRecurrence(current)
  const belongsToCycle=Boolean(planCycleConfig(current.planId))
  const singleCycleInstance=Boolean(current.sourceTaskId && current.sourceTaskId!==current.id)
  const rotationFamily=repeat?.sourceId||current.sourceTaskId||current.id
  const storedRotation=(repeat||belongsToCycle)&&!singleCycleInstance&&rotationFamily
    ?parseRotationConfig(state.tasks.find(item=>item.id===rotationConfigId(rotationFamily))):null
  rotationGroupsByPerson=new Map((storedRotation?.people||[]).map((person,index)=>[
    rotationPersonKey(person),storedRotation.groups[index]
  ]))
  $('task-repeat-mode').value = belongsToCycle?'none':repeat?'repeat':'none'
  $('task-repeat-interval').value = repeat?.interval || 1
  $('task-repeat-unit').value = repeat?.unit || 'week'
  $('task-repeat-weekday').value=String(new Date((current.dueDate||todayISO())+'T12:00:00Z').getUTCDay())
  taskRepeatWeekdayChanged=false
  $('task-repeat-advance').value = belongsToCycle?'scheduled':(storedRotation?.advance || 'completion')
  $('task-rotation-mode').value = storedRotation?.mode || 'fixed'
  const dependencies = state.tasks.filter(item => item.planId === current.planId && item.id !== current.id && (!item.deleted || current.dependencyIds?.includes(item.id)))
  const people = [...state.tasks.flatMap(item => item.assignees || []), { name: session.name || '', email: session.email || '' }]
  taskEditor.setTask({...current,assignees:storedRotation?.people||current.assignees||[]}, { people, dependencies })
  const eventOptions = liveEvents().filter(event => event.startDate && (event.status !== 'cancelled' || event.id === current.eventId))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map(event => [event.id, event.title + ' · ' + formatDate(event.startDate) + (event.status === 'cancelled' ? ' · Cancelado' : '')])
  if (current.eventId && !eventOptions.some(([id]) => id === current.eventId)) eventOptions.push([current.eventId, 'Evento indisponível · vínculo preservado'])
  setOptions($('task-event'), eventOptions, current.eventId || '', ['', 'Sem evento-alvo'])
  $('task-date-mode').value = current.dateMode || 'manual'
  $('task-offset').value = current.dueOffsetDays ?? 0
  $('legacy-relative-dates').hidden = current.dateMode !== 'event'
  $('task-advanced').open = !!current.dependencyIds?.length || current.dateMode === 'event' || (!!task && !bucketStatus(bucketName(current.bucketId)))
  $('task-details').open = !!(current.description || current.checklist?.length)
  renderTaskActivity($('task-history'),task,activity,activityState)
  updateTaskEventFields()
  $('delete-task-button').hidden = !task
  if(!dialog.open)dialog.showModal()
  else $('task-form').querySelector('.dialog-body').scrollTop=0
  $('task-title').focus()
}
function updateTaskEventFields(recalculate = false) {
  const event = liveEvents().find(item => item.id === value('task-event'))
  if (!event && value('task-date-mode') === 'event') $('task-date-mode').value = 'manual'
  const relative = value('task-date-mode') === 'event' && !!event
  $('task-date-mode').querySelector('[value="event"]').disabled = !event
  $('task-offset').disabled = !relative
  $('task-offset').closest('.field')?.classList.toggle('is-disabled', !relative)
  $('task-event-hint').textContent = event
    ? 'Evento-alvo: ' + event.title + ' · ' + formatDate(event.startDate) + '. ' + (relative ? 'Esta demanda antiga usa um prazo relacionado ao evento.' : 'O prazo desta demanda é independente da data do evento.')
    : ''
  if (recalculate && relative) {
    const oldDue = value('task-due')
    const proposed = addDays(event.startDate, Number(value('task-offset')))
    if (proposed) {
      if (!value('task-start') || value('task-start') === oldDue) $('task-start').value = proposed
      $('task-due').value = proposed
    }
  }
  updateTaskRepeatFields()
}

const rotationPersonKey=person=>(person.email||person.name||'').trim().toLocaleLowerCase('pt-BR')
function currentRotationSettings(){
  const people=taskEditor.getAssignees()
  const groups=people.map((person,index)=>{
    const value=rotationGroupsByPerson.get(rotationPersonKey(person))
    return Number.isInteger(value)?value:index
  })
  return {mode:value('task-rotation-mode'),advance:value('task-repeat-advance'),people,groups}
}
function updateRotationEditor(){
  const selectedTask=byId('tasks',value('task-id'))
  const cyclePlan=planCycleConfig(value('task-plan'))
  const singleCycleInstance=Boolean(selectedTask?.sourceTaskId&&selectedTask.sourceTaskId!==selectedTask.id)
  const enabled=value('task-repeat-mode')==='repeat'||Boolean(cyclePlan&&!singleCycleInstance)
  const mode=value('task-rotation-mode')
  const active=enabled&&mode!=='fixed'
  $('task-rotation-roster').hidden=!active
  $('task-rotation-people-hint').hidden=!active
  $('task-rotation-preview-wrap').hidden=!enabled
  $('task-rotation-roster-hint').textContent=mode==='groups'
    ? 'Defina a ordem dos grupos. Se alguém servir em todas as vezes, selecione Fixo.'
    : 'Reordene as pessoas. Marque Fixo para quem deve acompanhar todos os turnos.'
  const roster=taskEditor.getAssignees()
  const list=$('task-rotation-list')
  list.replaceChildren()
  if(active){
    roster.forEach((person,index)=>{
      const label=person.name||person.email
      const row=node('div',{class:'task-rotation-person'})
      row.append(node('span',{class:'task-rotation-person-name',text:(index+1)+'. '+label}))
      if(mode==='groups'){
        const selector=node('select',{'aria-label':'Grupo de '+label,onChange:e=>{
          rotationGroupsByPerson.set(rotationPersonKey(person),Number(e.target.value))
          updateRotationPreview()
        }})
        selector.append(node('option',{value:'-1',text:'Fixo (todos os turnos)'}))
        for(let group=0;group<Math.max(2,roster.length);group++){
          selector.append(node('option',{value:String(group),text:'Grupo '+(group+1)}))
        }
        selector.value=String(rotationGroupsByPerson.get(rotationPersonKey(person))??index)
        row.append(selector)
      }else{
        const isFixed=rotationGroupsByPerson.get(rotationPersonKey(person))===-1
        const fixed=node('label',{class:'task-rotation-fixed'},[
          node('input',{type:'checkbox',checked:isFixed,onChange:event=>{
            rotationGroupsByPerson.set(rotationPersonKey(person),event.target.checked?-1:index)
            updateRotationPreview()
          }}),
          node('span',{text:'Fixo'})
        ])
        row.append(fixed)
      }
      const up=button('↑',()=>{
        const revised=taskEditor.getAssignees()
        ;[revised[index],revised[index-1]]=[revised[index-1],revised[index]]
        taskEditor.setAssignees(revised)
      },'task-rotation-arrow')
      up.disabled=index===0
      up.setAttribute('aria-label','Mover '+label+' para cima')
      const down=button('↓',()=>{
        const revised=taskEditor.getAssignees()
        ;[revised[index],revised[index+1]]=[revised[index+1],revised[index]]
        taskEditor.setAssignees(revised)
      },'task-rotation-arrow')
      down.disabled=index===roster.length-1
      down.setAttribute('aria-label','Mover '+label+' para baixo')
      row.append(up,down)
      list.append(row)
    })
    if(!roster.length)list.append(node('p',{class:'task-rotation-empty',text:'Adicione duas ou mais pessoas acima.'}))
  }
  updateRotationPreview()
}
function updateRotationPreview(){
  const list=$('task-rotation-preview')
  list.replaceChildren()
  const cycleConfig=planCycleConfig(value('task-plan'))
  const existing=byId('tasks',value('task-id'))
  const singleCycleInstance=Boolean(existing?.sourceTaskId&&existing.sourceTaskId!==existing.id)
  if(value('task-repeat-mode')!=='repeat'&&(!cycleConfig||singleCycleInstance))return
  try{
    const settings=currentRotationSettings()
    if(cycleConfig){
      const dueDate=value('task-due')
      if(!dueDate)throw new Error('Informe a data de entrega para visualizar o rodízio.')
      const baseline=currentPlanCycle(cycleConfig,dueDate)
      const offset=Math.round((Date.parse(dueDate+'T12:00:00Z')-
        Date.parse(baseline+'T12:00:00Z'))/86400000)
      const todayCycle=currentPlanCycle(cycleConfig,todayISO())
      let cycle=baseline>todayCycle?baseline:todayCycle
      for(let n=0;n<4;n++){
        if(n)cycle=nextPlanCycle(cycleConfig,cycle)
        const targetDue=addDays(cycle,offset)
        const previewTask={...(existing||{}),assignees:settings.people}
        const people=assigneesForPlanCycle(cycleConfig,previewTask,settings,cycle,targetDue)
        list.append(node('li',{},[
          node('strong',{text:formatDate(targetDue)}),
          node('span',{text:people.map(person=>person.name||person.email).join(' + ')||'Sem responsável'})
        ]))
      }
    }else{
      const draft=taskRepeatDraft()
      const rule=taskRecurrence(draft)
      if(!rule||!draft.dueDate)throw new Error('Informe a data e o intervalo da repetição para visualizar o rodízio.')
      const index=recurrenceCycleIndex(rule,draft.dueDate)
      for(let n=0;n<4;n++){
        const date=n===0?draft.dueDate:recurrenceDateAt(rule,index+n)
        const people=rotationAssigneesForDate({...draft,assignees:settings.people},settings,date)
        list.append(node('li',{},[
          node('strong',{text:formatDate(date)}),
          node('span',{text:people.map(person=>person.name||person.email).join(' + ')||'Sem responsável'})
        ]))
      }
    }
  }catch(error){
    list.append(node('li',{class:'task-rotation-empty',text:error.message}))
  }
}

function taskRepeatDraft() {
  const previous = byId('tasks', value('task-id'))
  return setTaskRecurrence({
    ...(previous || {}), id: previous?.id || 'preview',
    dueDate: value('task-due'), dateMode: value('task-date-mode')
  }, value('task-repeat-mode') === 'repeat'
    ? { interval: Number(value('task-repeat-interval')), unit: value('task-repeat-unit'),
      resetAnchor:taskRepeatWeekdayChanged } : null)
}
function updateTaskRepeatFields() {
  const cycleConfig=planCycleConfig(value('task-plan'))
  const original=byId('tasks',value('task-id'))
  const singleCycleInstance=Boolean(original?.sourceTaskId&&original.sourceTaskId!==original.id)
  const inCycle=Boolean(cycleConfig)
  const enabled = !inCycle&&value('task-repeat-mode') === 'repeat'
  const rotationEnabled=inCycle&&!singleCycleInstance
  $('task-repeat-title-text').textContent=inCycle?'Responsáveis por ciclo':'Repetição'
  $('task-repeat-title').querySelector('.optional-tag').hidden=inCycle
  $('task-repeat-mode').closest('.field').hidden=inCycle
  $('task-repeat-mode').disabled=inCycle
  $('task-repeat-advance-field').hidden=inCycle
  $('task-repeat-hint').textContent=inCycle
    ?singleCycleInstance
      ?'Esta ocorrência pertence a um ciclo específico. Para alterar o rodízio dos próximos ciclos, edite a demanda original.'
      :'As datas se repetem pelo plano. Escolha abaixo os responsáveis fixos, rodízio individual ou por grupos.'
    :'Esta demanda acontece uma única vez.'
  $('task-rotation-settings').hidden = !(enabled||rotationEnabled)
  $('task-repeat-advance').disabled = !enabled
  $('task-rotation-mode').disabled = !(enabled||rotationEnabled)
  $('task-repeat-options').hidden = !enabled
  $('task-repeat-interval').disabled = !enabled
  $('task-repeat-unit').disabled = !enabled
  $('task-repeat-interval').required = enabled
  $('task-repeat-unit').required = enabled
  const weekly=enabled&&value('task-repeat-unit')==='week'
  const saved=byId('tasks',value('task-id'))
  const generated=saved?.sourceTaskId&&saved.sourceTaskId!==saved.id
  $('task-repeat-weekday-wrap').hidden=!weekly
  $('task-repeat-weekday').disabled=!weekly||Boolean(generated)
  $('task-repeat-weekday').title=generated
    ? 'Para alterar o dia de toda a série, edite a demanda original.'
    : 'Dia da semana em que a demanda se repetirá'
  for (const option of $('task-repeat-unit').options) {
    const names = { day: ['Dia', 'Dias'], week: ['Semana', 'Semanas'], month: ['Mês', 'Meses'] }[option.value]
    option.textContent = names[Number(value('task-repeat-interval')) === 1 ? 0 : 1]
  }
  const hint = $('task-repeat-hint')
  hint.classList.remove('is-error')
  if (inCycle || !enabled) {
    hint.textContent=inCycle
      ?singleCycleInstance
        ?'Esta edição altera somente esta ocorrência. O rodízio geral fica na demanda original.'
        :'O plano gera os próximos ciclos automaticamente. O rodízio avança por período, sem depender da conclusão.'
      :'Esta demanda acontece uma única vez.'
    updateRotationEditor()
    return
  }
  try {
    const next = nextRecurrenceDate(taskRepeatDraft())
    if (!next) throw new Error('Confira a data de entrega e o intervalo da repetição.')
    hint.textContent = value('task-repeat-advance') === 'scheduled'
      ? 'As próximas quatro ocorrências serão preparadas automaticamente, mesmo sem concluir a anterior. A lista será renovada quando alguém abrir o Planner. Para encerrar, escolha “Não repetir” na ocorrência que define a série.'
      : 'Ao concluir esta demanda, a próxima será criada para ' + formatDate(next) + ', com o checklist reiniciado. Para encerrar, escolha “Não repetir” na ocorrência pendente.'
  } catch (error) {
    hint.textContent = error.message
    hint.classList.add('is-error')
  }
  updateRotationEditor()
}
for (const id of ['task-repeat-mode', 'task-repeat-interval', 'task-repeat-unit']) $(id).addEventListener('input', updateTaskRepeatFields)
$('task-repeat-weekday').addEventListener('change',()=>{
  const date=value('task-due')||todayISO()
  const monday=pmWeekStart(date)
  const selected=Number(value('task-repeat-weekday'))
  const next=addDays(monday,(selected+6)%7)
  if(next&&next!==date){
    $('task-due').value=next
    if(value('task-start')&&value('task-start')>next)$('task-start').value=next
  }
  taskRepeatWeekdayChanged=true
  updateTaskRepeatFields()
})
for (const id of ['task-repeat-advance','task-rotation-mode']) $(id).addEventListener('change', updateRotationEditor)
$('task-event').addEventListener('change', () => updateTaskEventFields(true))
$('task-date-mode').addEventListener('change', () => updateTaskEventFields(true))
$('task-offset').addEventListener('input', () => updateTaskEventFields(true))
$('task-due').addEventListener('input', () => {
  if(value('task-due'))$('task-repeat-weekday').value=
    String(new Date(value('task-due')+'T12:00:00Z').getUTCDay())
  if (value('task-date-mode') === 'event') {
    $('task-date-mode').value = 'manual'
    updateTaskEventFields()
  }
  updateTaskRepeatFields()
})
$('task-plan').addEventListener('change', () => {
  fillBucketSelect($('task-bucket'), value('task-plan'))
  updateTaskRepeatFields()
  taskEditor.setDependencies(liveTasks().filter(task => task.planId === value('task-plan') && task.id !== value('task-id')))
})
$('task-bucket').addEventListener('change', () => {
  const status = bucketStatus(bucketName(value('task-bucket')))
  if (status) $('task-status').value = status
})
$('task-status').addEventListener('change', () => {
  const bucket = standardBucket(value('task-plan'), value('task-status'))
  if (bucket) $('task-bucket').value = bucket.id
})
$('task-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.submitter || $('task-form').querySelector('[type=submit]')
  submit.disabled = true
  try {
    const previous = byId('tasks', value('task-id'))
    if (value('task-id') && !previous) throw new Error('Esta demanda não está mais disponível. Feche a janela e atualize a tela.')
    if (previous && String(previous.version) !== $('task-dialog').dataset.version) throw new Error('Esta demanda foi atualizada por outra pessoa. Feche e abra novamente antes de salvar.')
    const editorError = taskEditor.validate()
    if (editorError) throw new Error(editorError)
    let task = { ...(previous || {}), id: previous?.id || newId(), title: value('task-title'), planId: value('task-plan'), bucketId: value('task-bucket'), team: value('task-team'), description: value('task-description'), assignees: taskEditor.getAssignees(), startDate: value('task-start'), dueDate: value('task-due'), status: value('task-status'), priority: value('task-priority'), checklist: taskEditor.getChecklist(), dependencyIds: taskEditor.getDependencyIds(), eventId: value('task-event'), dateMode: value('task-date-mode'), dueOffsetDays: value('task-date-mode') === 'event' ? Number(value('task-offset')) : null }
    const linkedEvent = liveEvents().find(event => event.id === task.eventId)
    if (linkedEvent?.status === 'cancelled' && previous?.eventId !== task.eventId) throw new Error('Este evento foi cancelado. Escolha outro evento ou salve como demanda sem evento-alvo.')
    if (task.dateMode === 'event') {
      const linked = liveEvents().find(event => event.id === task.eventId)
      if (!linked?.startDate || !Number.isInteger(task.dueOffsetDays) || Math.abs(task.dueOffsetDays) > 365) throw new Error('Selecione um evento e um intervalo de até 365 dias para o prazo relativo.')
      task.dueDate = addDays(linked.startDate, task.dueOffsetDays)
    }
    const cycleConfig=planCycleConfig(task.planId)
    if(cycleConfig&&!task.dueDate)throw new Error('Informe a data de entrega da demanda no ciclo de referência do plano.')
    const singleCycleInstance=Boolean(previous?.sourceTaskId&&previous.sourceTaskId!==previous.id)
    if(!cycleConfig){
      task = setTaskRecurrence(task, value('task-repeat-mode') === 'repeat'
        ? { interval: Number(value('task-repeat-interval')), unit: value('task-repeat-unit'),
          resetAnchor:taskRepeatWeekdayChanged } : null)
    }
    const config=cycleConfig&&!singleCycleInstance
      ?{...currentRotationSettings(),
        sourceId:taskRecurrence(task)?.sourceId||task.id,advance:'scheduled'}
      :!cycleConfig&&taskRecurrence(task)?currentRotationSettings():null
    if(config){
      rotationConfigRecord(task,config)
      task.assignees=cycleConfig
        ?assigneesForPlanCycle(cycleConfig,task,config,
          currentPlanCycle(cycleConfig,task.dueDate),task.dueDate)
        :rotationAssigneesForDate(task,config,task.dueDate)
    }
    const errors = validateTask(task, state.tasks)
    if (errors.length) throw new Error(errors.join(' '))
    if (task.assignees.length > 10 || task.checklist.length > 20 || task.dependencyIds.length > 20) throw new Error('Use até 10 responsáveis, 20 itens de checklist e 20 dependências.')
    if (task.description.length > 10000 || task.checklist.some(item => item.text.length > 300)) throw new Error('Use até 10.000 caracteres na descrição e 300 em cada item do checklist.')
    task.reviewRequired = false
    task.reviewReason = ''
    await action(() => save('tasks',task,config?{rotationConfig:config}:{}),
      previous ? 'Demanda atualizada.' : 'Demanda criada.')
    $('task-dialog').close()
  } catch (error) { $('task-feedback').textContent = error.message }
  finally { submit.disabled = false }
})
// A exclusão num plano recorrente tem escopo explícito: só esta semana
// ou esta semana e as seguintes. O histórico anterior fica intacto.
function chooseRecurringTaskDeletion(task) {
  const dialog=$('recurring-delete-dialog')
  const plan=byId('plans',task.planId)
  $('recurring-delete-message').textContent='A demanda “'+task.title+'” faz parte do plano recorrente “'+(plan?.name||'Plano')+'”. O que deseja excluir?'
  dialog.returnValue=''
  return new Promise(resolve=>{
    const single=$('recurring-delete-single')
    const future=$('recurring-delete-future')
    const cancel=$('recurring-delete-cancel')
    const selectOne=()=>dialog.close('single')
    const selectFuture=()=>dialog.close('future')
    const dismiss=()=>dialog.close('cancel')
    const onClose=()=>{
      single.removeEventListener('click',selectOne)
      future.removeEventListener('click',selectFuture)
      cancel.removeEventListener('click',dismiss)
      resolve(['single','future'].includes(dialog.returnValue)?dialog.returnValue:null)
    }
    single.addEventListener('click',selectOne)
    future.addEventListener('click',selectFuture)
    cancel.addEventListener('click',dismiss)
    dialog.addEventListener('close',onClose,{once:true})
    dialog.showModal()
  })
}
async function deleteTask(task) {
  if (!task) return
  const recurring=planCycleConfig(task.planId)
  const choice=recurring
    ?await chooseRecurringTaskDeletion(task)
    :await confirmAction('Excluir demanda?', 'A demanda “'+task.title+'” deixará de aparecer nas visões. As tarefas que dependem dela precisarão de revisão.')?'single':null
  if (!choice) return
  try {
    if(!recurring) {
      await action(()=>save('tasks',{...task,deleted:true}),'Demanda excluída.')
    }else if(choice==='single') {
      const family=taskPlanFamily(task)
      const occurrence=task.id===family?keepPlanFamilySource(task):{...task,deleted:true}
      await action(async()=>{
        // Compatibilidade: uma origem excluída antes desta melhoria pode ter
        // cópias futuras já criadas. A escolha explícita "somente esta"
        // conserva a origem como modelo invisível para os próximos ciclos.
        const original=byId('tasks',family)
        if(task.id!==family&&original?.deleted&&original.templateKey!=='plan-family-source-v1'
          &&original.dueDate&&!byId('tasks',planFamilyStopId(task.planId,family))) {
          await save('tasks',keepPlanFamilySource(original))
        }
        await save('tasks',occurrence)
      },'Somente esta ocorrência foi excluída. As próximas serão mantidas.')
    }else{
      const family=taskPlanFamily(task)
      const cutoff=cycleForPlanTask(recurring,task)
      if(!cutoff)throw new Error('Não foi possível identificar a semana da demanda.')
      const oldStop=byId('tasks',planFamilyStopId(task.planId,family))
      const marker=planFamilyStopRecord(task,cutoff,oldStop)
      // A interrupção é gravada primeiro, bloqueando novas gerações inclusive
      // em sessões de outros usuários. Depois retiramos instâncias já existentes.
      await action(async()=>{
        await save('tasks',marker)
        const upcoming=state.tasks.filter(item=>item.planId===task.planId&&!item.deleted
          &&taskPlanFamily(item)===family&&cycleForPlanTask(recurring,item)>=marker.cycleKey)
        for(const occurrence of upcoming) {
          await save('tasks',occurrence.id===family
            ?keepPlanFamilySource(occurrence):{...occurrence,deleted:true})
        }
      },'Esta ocorrência e as próximas foram excluídas. As semanas anteriores foram preservadas.')
    }
    if($('task-dialog').open)$('task-dialog').close()
  }catch(error){$('task-feedback').textContent=error?.message||'Não foi possível excluir a demanda.'}
}
$('delete-task-button').addEventListener('click', () => deleteTask(byId('tasks', value('task-id'))))

function openPlan(plan = null, defaults = {}) {
  $('plan-form').reset()
  formWizards.plan?.reset()
  $('plan-feedback').textContent = ''
  $('plan-id').value = plan?.id || ''
  $('plan-dialog').dataset.version = plan?.version ?? ''
  $('plan-name').value = plan?.name || ''
  $('plan-owner-email').value=plan?planOwnerEmail(plan):(session.email||'').toLowerCase()
  const creator=$('plan-creator-row')
  creator.hidden=!plan
  creator.textContent=plan?'Criado por: '+(plan.createdBy||'Registro antigo'):''
  loadAuthorizedPlanOwners(plan)
  $('plan-dialog-title').textContent = plan ? 'Editar plano' : 'Novo plano'
  const repeatSettings=plan?planCycleConfig(plan.id):null
  $('plan-kind').value = repeatSettings?'recurring':plan?.kind || defaults.kind || 'continuous'
  $('plan-repeat-unit').value=repeatSettings?.unit||'week'
  $('plan-repeat-interval').value=String(repeatSettings?.interval||1)
  $('plan-repeat-anchor').value=repeatSettings?.anchor||pmDefaultPlanCycleAnchor('week')
  $('plan-description').value = plan?.description || ''
  const weekSettings=repeatSettings?.unit==='week'?repeatSettings:null
  const fallbackStep=(weekSettings?.interval||1)*7
  const fallbackAnchor=weekSettings?.anchor||$('plan-repeat-anchor').value
  // Um plano novo começa hoje por padrão; ao editar, preserva uma data vazia.
  $('plan-start').value = plan
    ? (plan.startDate || '')
    : (defaults.startDate || (value('plan-kind')==='recurring'
      ? addDays(fallbackAnchor,-(fallbackStep-1)) : todayISO()))
  $('plan-due').value = plan?.dueDate || defaults.dueDate ||
    (value('plan-kind')==='recurring' ? fallbackAnchor : '')
  $('plan-start').dataset.previous=$('plan-start').value
  pmUpdatePlanRepeatFields()
  $('plan-buckets').value = plan ? state.buckets.filter(bucket => bucket.planId === plan.id && !bucket.deleted).sort((a, b) => a.order - b.order).map(bucket => bucket.name).join('\n') : 'A fazer\nEm andamento\nConcluído'
  $('plan-advanced').open = !!plan || !!defaults.startDate
  $('delete-plan-button').hidden = !plan
  $('delete-plan-button').textContent = 'Arquivar plano'
  $('plan-dialog').showModal()
  $('plan-name').focus()
}
function pmDefaultPlanCycleAnchor(unit){
  const day=todayISO()
  if(unit==='week'){
    const weekday=new Date(day+'T12:00:00Z').getUTCDay()
    return addDays(day,(7-weekday)%7)
  }
  return day
}
function pmUpdatePlanRepeatFields(){
  const recurring=value('plan-kind')==='recurring'
  const weekly=recurring&&value('plan-repeat-unit')==='week'
  const interval=Number(value('plan-repeat-interval'))
  const span=Number.isInteger(interval)&&interval>0?interval*7:7
  $('plan-repeat-fields').hidden=!recurring
  $('plan-date-fields').hidden=recurring&&!weekly
  $('plan-repeat-interval').required=recurring
  $('plan-repeat-anchor').required=recurring&&!weekly
  $('plan-repeat-anchor').closest('.field').hidden=weekly
  $('plan-start').required=weekly
  $('plan-due').required=weekly
  $('plan-start-caption').textContent=weekly?'Início do primeiro ciclo':'Início'
  $('plan-due-caption').textContent=weekly?'Prazo do primeiro ciclo':'Prazo do projeto'
  $('plan-cycle-preview').hidden=!weekly
  if(!weekly)return
  if(!value('plan-start')){
    const anchor=value('plan-repeat-anchor')||pmDefaultPlanCycleAnchor('week')
    $('plan-start').value=addDays(anchor,-(span-1))
    $('plan-start').dataset.previous=$('plan-start').value
  }
  if(!value('plan-due'))$('plan-due').value=addDays(value('plan-start'),span-1)
  const start=value('plan-start'),due=value('plan-due')
  const end=addDays(start,span-1)
  $('plan-repeat-anchor').value=end
  const weekday=date=>new Intl.DateTimeFormat('pt-BR',{weekday:'long',timeZone:'UTC'})
    .format(new Date(date+'T12:00:00Z'))
  const correct=due>=start&&due<=end
  $('plan-cycle-preview').textContent=correct
    ?'Repete a cada '+interval+' semana(s). Início sempre '+weekday(start)+
      '; prazo sempre '+weekday(due)+'. Primeiro ciclo: '+formatDate(start)+' a '+formatDate(due)+
      '. Os próximos mantêm esses mesmos dias da semana.'
    :'O prazo deve estar entre '+formatDate(start)+' e '+formatDate(end)+
      ' para não ultrapassar a duração deste ciclo.'
  $('plan-cycle-preview').classList.toggle('is-invalid',!correct)
}
$('plan-kind').addEventListener('change', () => {
  pmUpdatePlanRepeatFields()
  if (!value('plan-id')) $('plan-buckets').value = 'A fazer\nEm andamento\nConcluído'
})
$('plan-repeat-unit').addEventListener('change',()=>{
  if(!value('plan-id'))$('plan-repeat-anchor').value=pmDefaultPlanCycleAnchor(value('plan-repeat-unit'))
  pmUpdatePlanRepeatFields()
})
$('plan-repeat-interval').addEventListener('input',pmUpdatePlanRepeatFields)
$('plan-start').addEventListener('change',()=>{
  if(value('plan-kind')==='recurring'&&value('plan-repeat-unit')==='week'){
    const previous=$('plan-start').dataset.previous,next=value('plan-start')
    if(previous&&next&&value('plan-due')){
      const difference=Math.round((Date.parse(next+'T12:00:00Z')-Date.parse(previous+'T12:00:00Z'))/86400000)
      if(Number.isFinite(difference))$('plan-due').value=addDays(value('plan-due'),difference)
    }
  }
  $('plan-start').dataset.previous=value('plan-start')
  pmUpdatePlanRepeatFields()
})
$('plan-due').addEventListener('change',pmUpdatePlanRepeatFields)
$('plan-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.submitter || $('plan-form').querySelector('[type=submit]')
  submit.disabled = true
  let transferringOwner=false
  try {
    const old = byId('plans', value('plan-id'))
    if (value('plan-id') && !old) throw new Error('Este plano não está mais disponível. Feche a janela e atualize a tela.')
    if (old && String(old.version) !== $('plan-dialog').dataset.version) throw new Error('Este plano foi atualizado. Feche e abra novamente.')
    const wantsRecurrence=value('plan-kind')==='recurring'
    const unit=value('plan-repeat-unit')
    const interval=Number(value('plan-repeat-interval'))
    const weekly=wantsRecurrence&&unit==='week'
    const firstStart=value('plan-start'),firstDue=value('plan-due')
    const anchor=weekly?addDays(firstStart,interval*7-1):value('plan-repeat-anchor')
    if(weekly&&(!firstStart||!firstDue||!Number.isInteger(interval)||interval<1
      ||interval>999||firstDue<firstStart||firstDue>anchor)){
      throw new Error('O primeiro ciclo semanal precisa de início e prazo dentro do intervalo escolhido.')
    }
    const settings=wantsRecurrence?{unit,interval,anchor}:null
    const ownerEmail=value('plan-owner-email').toLowerCase()
    if(!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(ownerEmail)||ownerEmail.length>254){
      throw new Error('Informe o e-mail válido do responsável autorizado pela Comissão.')
    }
    const ownerCandidates=planOwnerCandidates(old)
    const ownerName=(old?.ownerEmail||'').toLowerCase()===ownerEmail&&old?.ownerName
      ?old.ownerName
      :String(ownerCandidates.get(ownerEmail)||'').slice(0,120)
    // Planos legados usam createdBy como responsável até serem transferidos.
    // Não grava campos novos quando não houve transferência, mantendo o
    // salvamento antigo compatível com regras ainda não atualizadas.
    const originalOwner=String(old?.createdBy||session.email||'').toLowerCase()
    const ownerChanged=Boolean(old?.ownerEmail)||ownerEmail!==originalOwner
    transferringOwner=ownerEmail!==originalOwner
    const plan = { ...(old || {}), id: old?.id || newId(), name: value('plan-name'),
      ...(ownerChanged?{ownerEmail,ownerName}:{}),
      // A configuração recorrente ocupa um registro técnico compatível
      // com as regras atuais do Firestore.
      kind:wantsRecurrence?'continuous':value('plan-kind'),
      description:value('plan-description'),
      startDate:weekly||!wantsRecurrence?firstStart:'',
      dueDate:weekly||!wantsRecurrence?firstDue:'' }
    const existingCycleConfig=old?state.tasks.find(task=>task.id===planCycleConfigId(plan.id)):null
    if(settings)planCycleConfigRecord(plan,settings,existingCycleConfig)
    if (!plan.name || plan.name.length > 120 || (plan.startDate && plan.dueDate && plan.startDate > plan.dueDate)) throw new Error('Confira o nome e as datas do plano.')
    const names = [...new Set(value('plan-buckets').split('\n').map(name => name.trim()).filter(Boolean))]
    if (names.length > 30 || names.some(name => name.length > 80)) throw new Error('Use até 30 buckets, cada um com até 80 caracteres.')
    const existing = state.buckets.filter(bucket => bucket.planId === plan.id && !bucket.deleted)
    const removed = existing.filter(bucket => !names.includes(bucket.name))
    if (removed.some(bucket => state.tasks.some(task => !task.deleted && task.bucketId === bucket.id) || state.routines.some(routine => routine.bucketId === bucket.id))) throw new Error('Mova as demandas e rotinas de um bucket antes de removê-lo ou alterar seu nome.')
    await action(async () => {
      const savedPlan = await save('plans', plan)
      $('plan-id').value = savedPlan.id
      $('plan-dialog').dataset.version = String(savedPlan.version)
      for (let index = 0; index < names.length; index++) {
        const found = existing.find(bucket => bucket.name === names[index])
        await save('buckets', { ...(found || {}), id: found?.id || newId(), planId: plan.id, name: names[index], order: index })
      }
      for (const bucket of removed) await save('buckets', { ...bucket, deleted: true })
      if(settings){
        const configuration=planCycleConfigRecord(plan,settings,existingCycleConfig)
        await save('tasks',configuration,existingCycleConfig
          ?{expectedVersion:existingCycleConfig.version}:{})
      }else if(parsePlanCycleConfig(existingCycleConfig)){
        await save('tasks',{...existingCycleConfig,templateKey:''},
          {expectedVersion:existingCycleConfig.version})
      }
    }, 'Plano salvo.')
    $('plan-filter').value = plan.id
    $('plan-dialog').close()
    changeView('board', { preserveFilters: true })
  } catch (error) {
    $('plan-feedback').textContent=error?.code==='permission-denied'&&transferringOwner
      ?'Não foi possível transferir o plano. Confirme que o responsável está ativo na Comissão e que as novas regras do Firebase foram publicadas.'
      :error.message
  }
  finally { submit.disabled = false }
})
$('delete-plan-button').addEventListener('click', async () => {
  const plan = byId('plans', value('plan-id'))
  if (!plan || !await confirmAction('Arquivar plano?', 'O plano e suas demandas sairão das visões ativas. O histórico será preservado.')) return
  try { await action(() => store.remove('plans', plan.id, { expectedVersion: plan.version }), 'Plano arquivado.'); $('plan-dialog').close() } catch {}
})
function openRoutine(routine = null) {
  $('routine-form').reset()
  $('routine-feedback').textContent = ''
  $('routine-id').value = routine?.id || ''
  $('routine-dialog').dataset.version = routine?.version ?? ''
  $('routine-title').value = routine?.title || ''
  setOptions($('routine-plan'), activePlans().map(plan => [plan.id, plan.name]), routine?.planId || selectedPlan())
  fillBucketSelect($('routine-bucket'), value('routine-plan'), routine?.bucketId)
  $('routine-team').value = routine?.team || ''
  $('routine-assignees').value = assigneeText(routine?.assignees)
  $('routine-weekday').value = routine?.weekday ?? 1
  $('routine-priority').value = routine?.priority || 'normal'
  $('delete-routine-button').hidden = !routine
  $('routine-dialog').showModal()
}
$('routine-plan').addEventListener('change', () => fillBucketSelect($('routine-bucket'), value('routine-plan')))
async function generateRoutine(routine) {
  const additions = generateWeeklyTasks(routine, todayISO(), addDays(todayISO(), 27), state.tasks)
  for (const task of additions) await save('tasks', task)
  return additions.length
}
$('routine-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.submitter
  submit.disabled = true
  try {
    const old = byId('routines', value('routine-id'))
    if (value('routine-id') && !old) throw new Error('Esta rotina foi excluída. Feche a janela e atualize a tela.')
    if (old && String(old.version) !== $('routine-dialog').dataset.version) throw new Error('Esta rotina mudou. Feche e abra novamente.')
    const routine = { ...(old || {}), id: old?.id || newId(), title: value('routine-title'), planId: value('routine-plan'), bucketId: value('routine-bucket'), team: value('routine-team'), description: '', assignees: parseAssignees(value('routine-assignees')), weekday: Number(value('routine-weekday')), priority: value('routine-priority'), active: true }
    if (!routine.title || routine.title.length > 160 || !routine.planId) throw new Error('Informe o nome da rotina e o plano.')
    await action(async () => { await save('routines', routine); await generateRoutine(routine) }, 'Rotina salva e próximas quatro semanas geradas.')
    $('routine-dialog').close()
  } catch (error) { $('routine-feedback').textContent = error.message }
  finally { submit.disabled = false }
})
$('delete-routine-button').addEventListener('click', async () => {
  const routine = byId('routines', value('routine-id'))
  if (!routine || !await confirmAction('Excluir rotina?', 'A geração de novas ocorrências será encerrada. As demandas já criadas serão mantidas.')) return
  try { await action(() => store.remove('routines', routine.id, { expectedVersion: routine.version }), 'Rotina excluída.'); $('routine-dialog').close() } catch {}
})
function openEvent(event = null) {
  $('event-form').reset()
  $('event-feedback').textContent = ''
  $('event-id').value = event?.id || ''
  $('event-dialog').dataset.version = event?.version ?? ''
  $('event-title').value = event?.title || ''
  $('event-start').value = event?.startDate || todayISO()
  $('event-end').value = event?.endDate || event?.startDate || todayISO()
  const external = event?.source === 'google'
  for (const id of ['event-title', 'event-start', 'event-end']) $(id).disabled = external
  $('event-form').querySelector('[type=submit]').hidden = external
  $('delete-event-button').hidden = !event || (external && ((event.sourceKey?.startsWith('public-ical:') || event.sourceKey?.startsWith('public-ipb:')) || !session.isAdmin || !byId('events', event.id)))
  $('delete-event-button').textContent = external ? 'Ocultar no Planner' : 'Excluir evento'
  if (external) $('event-feedback').textContent = (event.status === 'cancelled' ? 'Evento cancelado ou retirado da fonte. Revise as demandas vinculadas. ' : '') + 'Origem: ' + (event.sourceCalendarId === calendarConfig.calendarId ? officialCalendarName() : event.calendarName || 'Google Agenda') + (event.sourceKey?.startsWith('public-ipb:') ? '. Calendário oficial da IPB, edição de 2026.' : '. Os dados são atualizados pelo Google Agenda.')
  $('event-dialog').showModal()
}
$('event-form').addEventListener('submit', async event => {
  event.preventDefault()
  const submit = event.submitter
  submit.disabled = true
  try {
    const old = byId('events', value('event-id'))
    if (value('event-id') && !old) throw new Error('Este evento não está mais disponível. Feche a janela e atualize a tela.')
    if (old?.source === 'google') return
    if (old && String(old.version) !== $('event-dialog').dataset.version) throw new Error('Este evento mudou. Feche e abra novamente.')
    const entry = { ...(old || {}), id: old?.id || newId(), source: 'manual', title: value('event-title'), startDate: value('event-start'), endDate: value('event-end'), allDay: true, status: 'confirmed' }
    if (!entry.title || !entry.startDate || entry.endDate < entry.startDate) throw new Error('Confira o título e as datas do evento.')
    let review = 0
    await action(async () => { await save('events', entry); if (old && old.startDate !== entry.startDate) review = await updateRelativeDates(old, entry) })
    notice('Evento salvo.' + (review ? ' ' + review + ' demanda(s) precisam de revisão de prazos.' : ''))
    $('event-dialog').close()
  } catch (error) { $('event-feedback').textContent = error.message }
  finally { submit.disabled = false }
})
$('delete-event-button').addEventListener('click', async () => {
  const event = byId('events', value('event-id'))
  if (!event || !await confirmAction('Remover evento do Planner?', 'As demandas vinculadas serão preservadas. A agenda original do Google permanece intacta.')) return
  try { await action(() => save('events', { ...event, deleted: true }), 'Evento removido das visões.'); $('event-dialog').close() } catch {}
})

document.querySelectorAll('[data-view]').forEach(control => control.addEventListener('click', () => chooseView(control)))
for (const id of ['plan-filter', 'team-filter', 'assignee-filter', 'status-filter', 'event-filter']) $(id).addEventListener('change', render)
$('search-filter').addEventListener('input', render)
$('clear-filters').addEventListener('click', () => { clearTaskFilters(); render() })
$('new-task-button').addEventListener('click', () => pmNewTask())
$('quick-new-plan').addEventListener('click', () => pmNewPlan())
$('mobile-new-plan').addEventListener('click', () => { $('mobile-more-menu').open = false; openPlan() })
$('new-plan-button').addEventListener('click', () => openPlan())
$('google-login').addEventListener('click', async () => {
  $('google-login').disabled = true
  $('auth-feedback').textContent = 'Abrindo o Google…'
  try { await store.login() } catch (error) { $('auth-feedback').textContent = error.message } finally { $('google-login').disabled = false }
})
for (const id of ['logout-button', 'switch-account']) $(id).addEventListener('click', async () => {
  clearPanelEntry('planner')
  try { await store.logout() } catch (error) { reportError(error) }
  window.location.replace('comissao.html')
})

function openCalendarSettings() {
  if (session.status !== 'authorized' || !session.isAdmin) return
  $('calendar-settings-feedback').textContent = ''
  $('calendar-source-url').value = calendarConfig.sourceUrl
  $('open-calendar-url').href = calendarWebUrl(calendarConfig.calendarId)
  $('calendar-config-status').textContent = calendarConfigError
    ? 'A configuração remota não pôde ser lida: ' + calendarConfigError
    : 'Origem oficial: ' + calendarConfig.calendarId + '. '
      + (hasDirectGoogleAccess() ? 'A atualização consulta diretamente o Google Agenda.' : 'A leitura depende da sincronização da cópia no GitHub até a ativação da API.')
  $('calendar-settings-dialog').showModal()
}

$('planner-settings-button').addEventListener('click', openCalendarSettings)
$('copy-calendar-url').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(value('calendar-source-url'))
    $('calendar-settings-feedback').textContent = 'Link copiado.'
  } catch { $('calendar-settings-feedback').textContent = 'Não foi possível copiar automaticamente. Selecione o endereço no campo.' }
})
$('calendar-source-url').addEventListener('input', () => {
  try { $('open-calendar-url').href = calendarWebUrl(parseCalendarSourceUrl(value('calendar-source-url')).calendarId) }
  catch { $('open-calendar-url').removeAttribute('href') }
})
$('calendar-settings-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (session.status !== 'authorized' || !session.isAdmin) return
  const submit = event.submitter
  try {
    const parsed = parseCalendarSourceUrl(value('calendar-source-url'))
    submit.disabled = true
    $('calendar-settings-feedback').textContent = 'Salvando a fonte oficial…'
    await store.saveCalendarConfig(parsed)
    $('calendar-settings-feedback').textContent = hasDirectGoogleAccess()
      ? 'Link salvo. O Planner consultará essa agenda diretamente no Google.'
      : 'Link salvo. O Planner consultará a nova agenda após a sincronização no GitHub.'
  } catch (error) {
    $('calendar-settings-feedback').textContent = error.code === 'permission-denied'
      ? 'O Firebase ainda precisa publicar as regras de acesso às configurações do Planner. O link não foi alterado.'
      : error?.message || 'Não foi possível salvar a agenda.'
  } finally { if (submit) submit.disabled = false }
})

function openCalendarNotifications() {
  if (session.status !== 'authorized') return
  const list = $('calendar-notifications-list')
  list.replaceChildren()
  if (!calendarUnread.length) list.append(node('p', { class: 'muted', text: 'Nenhuma novidade desde sua última consulta. O Planner verifica a agenda automaticamente.' }))
  for (const item of [...calendarUnread].reverse()) {
    const label = { added: 'Evento adicionado', changed: 'Evento alterado', removed: 'Evento removido' }[item.type] || 'Mudança na agenda'
    list.append(node('article', { class: 'calendar-alert-item' }, [
      node('div', { class: 'calendar-alert-icon', text: item.type === 'added' ? '+' : item.type === 'removed' ? '−' : '↻' }),
      node('div', {}, [
        node('strong', { text: label + ': ' + item.title }),
        node('p', { class: 'muted', text: [item.date ? formatDate(item.date) : '', item.detectedAt ? new Date(item.detectedAt).toLocaleString('pt-BR') : ''].filter(Boolean).join(' · ') })
      ])
    ]))
  }
  calendarUnread = []
  writeCalendarTracking(readCalendarTracking()?.events || summarizeCalendarEvents(publicEvents), [])
  updateCalendarBadge()
  $('calendar-notifications-dialog').showModal()
}
$('planner-notifications-button').addEventListener('click', openCalendarNotifications)
$('calendar-notifications-refresh').addEventListener('click', async () => {
  await refreshPublicCalendar()
  $('calendar-notifications-dialog').close()
  openCalendarNotifications()
})

const store = createPlannerStore({
  onActivity(items) {
    activity = items
    activityState = 'loaded'
    activityError = ''
    if(session.status === 'authorized' && currentView === 'reports')render()
    if($('task-dialog').open){
      const target=$('task-dialog').classList.contains('pm-task-read-mode')?$('pm-task-read-history'):$('task-history')
      if(target)renderTaskActivity(target,byId('tasks',value('task-id')),activity,activityState)
    }
  },
  onActivityError(error) {
    activityState = 'error'
    activityError = error?.message || 'Falha ao consultar as atividades.'
    if(session.status === 'authorized' && currentView === 'reports')render()
    if($('task-dialog').open){
      const target=$('task-dialog').classList.contains('pm-task-read-mode')?$('pm-task-read-history'):$('task-history')
      if(target)renderTaskActivity(target,byId('tasks',value('task-id')),activity,activityState)
    }
  },
  onSession(next) {
    if (['signed-out', 'pending', 'error'].includes(next.status)
        || (next.status === 'authorized' && !hasPanelEntry('planner', next.user?.uid))) {
      clearPanelEntry('planner')
      window.location.replace('comissao.html')
      return
    }
    const previousEmail = session.email
    const wasAdmin = session.isAdmin
    session = next
    if(previousEmail!==next.email||(wasAdmin&&!next.isAdmin)){
      authorizedPlanMembers=null
      ownerDirectoryRequest++
    }
    pmSetSession(next)
    const allowed = next.status === 'authorized'
    if (!allowed || previousEmail !== next.email || (wasAdmin && !next.isAdmin)) {
      authEpoch++
      googleClient = null
      googleCalendars = []
      calendarSelection.clear()
      document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close())
      if (!allowed) {
        state = { plans: [], buckets: [], tasks: [], events: [], routines: [] }
        activity = []
        activityState = 'loading'
        activityError = ''
        $('view-content').replaceChildren()
        $('notice').textContent = ''
        $('notice').hidden = true
      }
    }
    $('access-gate').hidden = true
    $('planner-app').hidden = !allowed
    $('auth-feedback').textContent = next.message || (next.status === 'checking' ? 'Verificando sua sessão…' : '')
    $('access-pending').hidden = next.status !== 'pending'
    $('pending-email').textContent = next.email || ''
    $('google-login').hidden = next.status === 'pending'
    $('member-email').textContent = next.name || next.email || ''
    $('planner-settings-button').hidden = !allowed || !next.isAdmin
    if ($('pm-calendar-sources-dialog')?.open) plannerSourcePopup?.render()
    if (allowed) {
      if (!calendarTimer) startCalendarPolling()
      calendarUnread = readCalendarTracking()?.unread || []
      updateCalendarBadge()
      render()
    } else {
      stopCalendarPolling()
      publicSnapshot = null
      publicEvents = []
      calendarUnread = []
      calendarLoadError = ''
      updateCalendarBadge()
    }
  },
  onConfig(next) {
    calendarConfigError = ''
    const newConfig = next && typeof next.calendarId === 'string' && typeof next.sourceUrl === 'string'
      ? { calendarId: next.calendarId, sourceUrl: next.sourceUrl,
          additionalSources: Array.isArray(next.additionalSources) ? next.additionalSources : [],
          removedSourceIds: Array.isArray(next.removedSourceIds) ? next.removedSourceIds : [] }
      : { calendarId: publicCalendar.id, sourceUrl: publicCalendar.sourceUrl,
          additionalSources: [], removedSourceIds: [] }
    const changed = calendarSourcesSignature(newConfig) !== calendarSourcesSignature(calendarConfig)
    const primaryChanged = newConfig.calendarId !== calendarConfig.calendarId
    calendarConfig = newConfig
    if (changed) {
      calendarConfigRevision++
      if (primaryChanged) {
        publicSnapshot = null
        publicEvents = []
        calendarUnread = readCalendarTracking()?.unread || []
        updateCalendarBadge()
      }
      calendarLoadError = ''
      if (session.status === 'authorized') setTimeout(refreshPublicCalendar, 100)
    }
    if ($('pm-calendar-sources-dialog')?.open) plannerSourcePopup?.render()
    if (session.status === 'authorized') render()
  },
  onConfigError(error) {
    calendarConfigError = error?.message || 'Não foi possível consultar as configurações.'
    if (session.status === 'authorized' && currentView === 'integrations') render()
  },
  onData(next) { state = next; if (session.status === 'authorized') { $('save-status').textContent = 'Sincronizado'; render() } },
  onError(error) {
    reportError(error)
    if (error.code === 'permission-denied') $('save-status').textContent = 'Configuração do acesso pendente'
  }
})

// Painel de fontes no menu das iniciais. Compartilha configurações com a Agenda
// Anual; não modifica o layout ou o CSS das visualizações do Planner.
plannerSourcePopup = setupPlannerCalendarSources({
  getConfig:()=>calendarConfig,
  getSession:()=>session,
  saveShared:changes=>store.saveCalendarSources(changes),
  onLocalChange:()=>{
    calendarConfigRevision++
    if(session.status==='authorized')void refreshPublicCalendar()
  },
  onDisplayChange:render,
  onEditPrimary:openCalendarSettings
})
