const norm = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .replace(/[^a-zA-Z0-9]+/g,' ').trim().toLowerCase();

export function calendarEventKey(event) {
  return norm(event.title)+'|'+event.startDate+'|'+event.endDate+'|'+(event.startAt||'')+'|'+(event.endAt||'');
}
