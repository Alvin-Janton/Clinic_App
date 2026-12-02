import { CircleAlert, LoaderCircle } from 'lucide-react'
import { locale, message, t } from './i18n'
import type { ReactNode } from 'react'
export const statuses = ['scheduled', 'arrived', 'missed', 'cancelled'] as const
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
export const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
export const dateLabel = (value: string) => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' }).format(new Date(`${value}T12:00:00`))
export const timeLabel = (value: string) => new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York' }).format(new Date(value))
export const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'Something went wrong. Please try again.'
export function Loading() { return <p role="status" className="loading"><LoaderCircle size={20} className="animate-spin" aria-hidden="true" />{t('Loading…')}</p> }
export function ErrorNotice({ text, retry }: { text: string; retry?: () => void }) { return <div role="alert" className="error-notice"><CircleAlert size={18} aria-hidden="true" /><span>{message(text)}</span>{retry && <button className="text-link" onClick={retry}>{t('Try again')}</button>}</div> }
export function PageTitle({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) { return <header className="page-title"><div><p className="eyebrow">{t('Community care, connected.')}</p><h1 tabIndex={-1}>{t(title)}</h1>{subtitle && <p className="muted">{t(subtitle)}</p>}</div><div className="actions">{actions}</div></header> }
export function Badge({ status }: { status: string }) { return <span className={`status-badge status-${status}`}>{t(titleCase(status))}</span> }
