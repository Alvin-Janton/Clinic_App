import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Pencil, Plus, Save, Trash2 } from 'lucide-react'
import { api, ApiError, type CollectionStatus, type Contact, type ContactInput, type MedicationCollection, type MedicationInputCollection } from './api'
import { t } from './i18n'
import { useUnsavedChanges } from './navigation'
import { dateLabel, ErrorNotice, errorText, Loading, timeLabel, today } from './ui'

const blankContact: ContactInput = { first_name: '', last_name: '', relationship: '', phone_number: '', email: null, is_emergency_contact: false }
function ContactForm({ contact, onSave, onCancel, busy }: { contact: Contact | null; onSave: (values: ContactInput) => Promise<void>; onCancel: () => void; busy: boolean }) {
  const [values, setValues] = useState<ContactInput>(contact ? { first_name: contact.first_name, last_name: contact.last_name, relationship: contact.relationship, phone_number: contact.phone_number, email: contact.email, is_emergency_contact: contact.is_emergency_contact } : blankContact)
  const initial = useRef(JSON.stringify(values))
  useUnsavedChanges(JSON.stringify(values) !== initial.current)
  const first = useRef<HTMLInputElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  return <form className="collection-form stack" aria-label={t(contact ? 'Edit related person' : 'Add related person')} onSubmit={event => { event.preventDefault(); void onSave({ ...values, email: values.email?.trim() || null }) }}><h3>{t(contact ? 'Edit related person' : 'Add related person')}</h3><fieldset disabled={busy} className="form-grid">{([['first_name', 'First name', 'text', 100], ['last_name', 'Last name', 'text', 100], ['relationship', 'Relationship', 'text', 50], ['phone_number', 'Phone number', 'tel', 30], ['email', 'Email address (optional)', 'email', 254]] as const).map(([key, label, type, max], index) => <label key={key}>{t(label)}{key !== 'email' && ' *'}<input ref={index === 0 ? first : undefined} className="field" required={key !== 'email'} maxLength={max} type={type} value={values[key] ?? ''} onChange={e => setValues({ ...values, [key]: e.target.value })} /></label>)}<label className="checkbox-label"><input type="checkbox" checked={values.is_emergency_contact} onChange={e => setValues({ ...values, is_emergency_contact: e.target.checked })} />{t('Emergency contact')}</label></fieldset><div className="actions justify-end"><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>{t('Cancel')}</button><button disabled={busy} className="primary-button"><Save size={16} />{t(busy ? 'Saving…' : 'Save related person')}</button></div></form>
}
export function RelatedPersons({ patientId, onAccessLost }: { patientId: number; onAccessLost: () => void }) {
  const [items, setItems] = useState<Contact[]>([])
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState<Contact | 'new' | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useEffect(() => { if (restoreFocus.current && !loading && !busy && editor === null) { button.current?.focus(); restoreFocus.current = false } }, [loading, busy, editor])
  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    api.contacts(patientId).then(value => { if (active) setItems(value.items) }).catch(cause => { if (active) setError(errorText(cause)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [patientId, revision])
  async function act(operation: () => Promise<unknown>) {
    if (busy) return
    setBusy(true); setError(''); setNotice(false)
    try { await operation(); restoreFocus.current = true; setEditor(null); setRemoving(null); setRevision(value => value + 1); setNotice(true) }
    catch (cause) { if (cause instanceof ApiError && cause.status === 403) onAccessLost(); else setError(errorText(cause)) }
    finally { setBusy(false) }
  }
  return <div className="collection-section"><div className="panel-heading"><div><h2>{t('Related persons')}</h2><p className="muted">{t('Contact information only. This does not grant access to the patient record.')}</p></div><button ref={button} className="primary-button" disabled={busy || editor !== null || loading} onClick={() => { setEditor('new'); setRemoving(null); setError(''); setNotice(false) }}><Plus size={16} />{t('Add related person')}</button></div>
    {error && <ErrorNotice text={error} retry={() => setRevision(value => value + 1)} />}{notice && <p role="status" className="success-notice">{t('Related persons updated.')}</p>}
    {editor !== null && <ContactForm key={editor === 'new' ? 'new' : editor.id} contact={editor === 'new' ? null : editor} busy={busy} onCancel={() => { if (window.confirm(t('Discard unsaved changes?'))) { restoreFocus.current = true; setEditor(null) } }} onSave={values => act(() => editor === 'new' ? api.createContact(patientId, values) : api.updateContact(patientId, editor.id, values))} />}
    {loading ? <Loading /> : !items.length ? <p className="empty-state">{t('No related persons recorded.')}</p> : <div className="contact-grid">{items.map(contact => <article className="contact-card" key={contact.id}><div className="flex justify-between gap-3"><h3>{contact.first_name} {contact.last_name}</h3>{contact.is_emergency_contact && <span className="pink-badge">{t('Emergency contact')}</span>}</div><p className="muted">{contact.relationship}</p><p>{contact.phone_number}</p>{contact.email && <p className="break-all">{contact.email}</p>}<div className="actions mt-4"><button disabled={busy || editor !== null} className="text-link" onClick={() => { setEditor(contact); setRemoving(null) }}><Pencil size={14} />{t('Edit related person')}<span className="sr-only"> {contact.first_name} {contact.last_name}</span></button><button disabled={busy || editor !== null} className="danger-link" onClick={() => setRemoving(contact.id)}><Trash2 size={14} />{t('Remove')}<span className="sr-only"> {contact.first_name} {contact.last_name}</span></button></div>{removing === contact.id && <div role="group" aria-label={t('Confirm removal')} className="warning-notice"><p>{t('Remove this related person?')}</p><div className="actions mt-3"><button disabled={busy} className="secondary-button" onClick={() => { setRemoving(null); button.current?.focus() }}>{t('Cancel')}</button><button disabled={busy} className="danger-button" onClick={() => void act(() => api.deleteContact(patientId, contact.id))}>{t('Confirm removal')}</button></div></div>}</article>)}</div>}
  </div>
}
const collectionLabels: Record<CollectionStatus, string> = { not_collected: 'Not yet collected', none_reported: 'Patient reports none', medications_reported: 'Medications reported' }
const initialCollection: MedicationInputCollection = { collection_status: 'not_collected', reported_on: null, items: [] }
export function ReportedMedications({ patientId, accountName, onAccessLost }: { patientId: number; accountName: (id: number | null) => string; onAccessLost: () => void }) {
  const [saved, setSaved] = useState<MedicationCollection | null>(null)
  const [draft, setDraft] = useState<MedicationInputCollection>(initialCollection)
  const [baseline, setBaseline] = useState(JSON.stringify(initialCollection))
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(false)
  const dirty = JSON.stringify(draft) !== baseline
  useUnsavedChanges(dirty)
  function accept(value: MedicationCollection) {
    const editable: MedicationInputCollection = { collection_status: value.collection_status, reported_on: value.reported_on, items: value.items.map(({ medication_name, reported_dose, reported_frequency }) => ({ medication_name, reported_dose, reported_frequency })) }
    setSaved(value); setDraft(editable); setBaseline(JSON.stringify(editable))
  }
  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    api.medications(patientId).then(value => { if (active) accept(value) }).catch(cause => { if (active) setError(errorText(cause)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [patientId, revision])
  function changeStatus(status: CollectionStatus) {
    if (status !== 'medications_reported' && draft.items.length && !window.confirm(t('This choice will remove the staged medication entries. Continue?'))) return
    setDraft({ collection_status: status, reported_on: status === 'not_collected' ? null : draft.reported_on ?? today(), items: status === 'medications_reported' ? draft.items : [] }); setNotice(false)
  }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (draft.collection_status === 'medications_reported' && !draft.items.length) { setError('Add at least one medication, or explicitly choose another collection status.'); return }
    setBusy(true); setError(''); setNotice(false)
    try { accept(await api.saveMedications(patientId, draft)); setNotice(true) }
    catch (cause) { if (cause instanceof ApiError && cause.status === 403) onAccessLost(); else setError(errorText(cause)) }
    finally { setBusy(false) }
  }
  if (loading) return <Loading />
  if (!saved) return <div className="collection-section"><ErrorNotice text={error} retry={() => setRevision(value => value + 1)} /></div>
  return <div className="collection-section"><div className="panel-heading"><div><h2>{t('Patient-reported medications')}</h2><p className="muted">{t('Current report only. No prescriptions, dispensing, or medication history.')}</p></div><span className="pink-badge">{t('Patient-reported · Unverified')}</span></div><p className="warning-notice">{t('Record what the patient tells you. This list has not been clinically verified and is not prescribing guidance.')}</p>
    {error && <ErrorNotice text={error} />}{notice && <p role="status" className="success-notice">{t('Medication report saved.')}</p>}
    <form className="stack" onSubmit={submit} aria-label={t('Medication report')}><fieldset disabled={busy} className="stack"><div className="form-grid"><label>{t('Collection status')}<select className="field" value={draft.collection_status} onChange={e => changeStatus(e.target.value as CollectionStatus)}>{Object.entries(collectionLabels).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}</select></label>{draft.collection_status !== 'not_collected' && <label>{t('Reported on')} *<input type="date" className="field" required max={today()} value={draft.reported_on ?? ''} onChange={e => setDraft({ ...draft, reported_on: e.target.value || null })} /></label>}</div>
    {draft.collection_status === 'not_collected' && <p className="empty-state compact">{t('Medication information has not yet been collected.')}</p>}
    {draft.collection_status === 'none_reported' && <p className="info-notice">{t('The patient explicitly reports taking no medications on this date.')}</p>}
    {draft.collection_status === 'medications_reported' && <><div className="medication-rows">{draft.items.map((item, index) => <div className="medication-row" key={index}><label>{t('Medication name')} *<input className="field" required maxLength={150} value={item.medication_name} onChange={e => setDraft({ ...draft, items: draft.items.map((row, i) => i === index ? { ...row, medication_name: e.target.value } : row) })} /></label><label>{t('Reported dose (optional)')}<input className="field" maxLength={100} value={item.reported_dose ?? ''} onChange={e => setDraft({ ...draft, items: draft.items.map((row, i) => i === index ? { ...row, reported_dose: e.target.value || null } : row) })} /></label><label>{t('Reported frequency (optional)')}<input className="field" maxLength={100} value={item.reported_frequency ?? ''} onChange={e => setDraft({ ...draft, items: draft.items.map((row, i) => i === index ? { ...row, reported_frequency: e.target.value || null } : row) })} /></label><button type="button" className="icon-button danger-link" aria-label={t('Remove medication {number}', { number: index + 1 })} onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })}><Trash2 size={18} /></button></div>)}</div>{!draft.items.length && <p className="warning-notice">{t('Add at least one medication, or explicitly choose another collection status.')}</p>}<button type="button" className="secondary-button self-start" disabled={draft.items.length >= 100} onClick={() => setDraft({ ...draft, items: [...draft.items, { medication_name: '', reported_dose: null, reported_frequency: null }] })}><Plus size={16} />{t('Add medication')}</button></>}
    </fieldset><div className="save-bar"><span className="muted">{dirty ? t('Unsaved changes') : t('All changes saved')}</span><div className="actions"><button type="button" disabled={busy || !dirty} className="secondary-button" onClick={() => { if (window.confirm(t('Discard unsaved changes?'))) { accept(saved); setError(''); setNotice(false) } }}>{t('Discard changes')}</button><button disabled={busy || !dirty} className="primary-button"><Save size={16} />{t(busy ? 'Saving…' : 'Save medication report')}</button></div></div></form>
    <p className="page-footnote">{saved.reported_on && <>{t('Reported on')}: {dateLabel(saved.reported_on)} · </>}{saved.updated_at ? t('Last recorded by {name} at {time}', { name: accountName(saved.updated_by_user_id), time: timeLabel(saved.updated_at) }) : t('No report saved yet.')}</p>
  </div>
}
