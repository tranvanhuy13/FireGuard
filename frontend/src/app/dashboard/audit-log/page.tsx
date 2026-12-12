'use client';

import React, { useCallback, useEffect, useState, useMemo } from 'react';
import RequireRole from '@/components/RequireRole';
import { useLanguage } from '@/context/LanguageContext';
import { Download, Search, FilterX, ChevronDown, ChevronUp, FileText, AlertCircle, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { isMockData } from '@/lib/api/client';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { fetchPage, clearPageCache } from '@/lib/api/pageCache';
import { authFetch } from '@/lib/api/authFetch';
import { API_URL } from '@/config';

interface AuditLog {
  id: string;
  timestamp: string;
  user: string;
  fullName?: string;
  action: string;
  target: string;
  ip: string;
  result: string;
  details?: string;
  userAgent?: string;
}

const normalizeSearchText = (value: string) =>
  value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

const UNEMITTED_ACTIONS = new Set([
  'notification.recipient.save',
  'notification.recipient.delete',
  'notification.recipient.test',
]);

export default function AuditLogPage() {
  return (
    <RequireRole roles={['admin']}>
      <AuditLogContent />
    </RequireRole>
  );
}

function AuditLogContent() {
  const { t } = useLanguage();
  const n = t.auditLog;

  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search.trim());
  const [total, setTotal] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [filterAction, setFilterAction] = useState('ALL');
  const [filterResult, setFilterResult] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const today = format(new Date(), 'yyyy-MM-dd');

  const [sortCol, setSortCol] = useState<keyof AuditLog>('timestamp');
  const [sortDesc, setSortDesc] = useState(true);

  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const translateAction = useCallback(
    (action: string) => (n.actions as Record<string, string>)[action] || action,
    [n.actions],
  );

  const knownActionCodes = useMemo(
    () => Object.keys(n.actions).filter(action => action.includes('.') && !UNEMITTED_ACTIONS.has(action)),
    [n.actions],
  );

  const realActionOptions = useMemo(
    () => Array.from(new Set([...knownActionCodes, ...logs.map(l => l.action).filter(Boolean)])).sort(),
    [knownActionCodes, logs],
  );

  const actionOptions = useMemo(
    () => (isMockData ? Object.keys(n.actions) : realActionOptions),
    [n.actions, realActionOptions],
  );

  // Map an exact localized action label back to its raw backend code so partial keywords still match username/target/detail.
  const resolveSearchTerm = useCallback((text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return '';
    const query = normalizeSearchText(trimmed);
    const matches = knownActionCodes.filter(code => normalizeSearchText(translateAction(code)) === query);
    return matches.length === 1 ? matches[0] : trimmed;
  }, [knownActionCodes, translateAction]);

  const serverQuery = useMemo(() => {
    const columns: Record<string, string> = { user: 'username', details: 'detail', timestamp: 'timestamp', action: 'action', target: 'target' };
    const query = new URLSearchParams({ limit: String(rowsPerPage), offset: String((page - 1) * rowsPerPage),
      search: isMockData ? debouncedSearch : resolveSearchTerm(debouncedSearch), action: filterAction === 'ALL' ? '' : filterAction,
      sort: columns[sortCol] || 'timestamp', direction: sortDesc ? 'desc' : 'asc' });
    if (dateFrom) query.set('date_from', new Date(`${dateFrom}T00:00:00`).toISOString());
    if (dateTo) {
      const end = new Date(`${dateTo}T00:00:00`); end.setDate(end.getDate() + 1);
      query.set('date_to', end.toISOString());
    }
    return query.toString();
  }, [rowsPerPage, page, debouncedSearch, filterAction, sortCol, sortDesc, dateFrom, dateTo, resolveSearchTerm]);

  useEffect(() => {
    if (!isMockData && search.trim() !== debouncedSearch) return;
    let isMounted = true;
    const controller = new AbortController();
    const fetchLogs = async () => {
      await Promise.resolve();
      if (!isMounted) return;
      setLoading(true);
      setError(null);
      try {
        if (isMockData) {
          const res = await fetch('/audit-logs', { signal: controller.signal });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data = await res.json();
          if (isMounted) setLogs(data.auditLogs || []);
        } else {
          const res = await fetchPage(`${API_URL}/audit-log?${serverQuery}`, controller.signal);
          if (!isMounted) return;
          if (res.status === 401) {
            setError(n.errors?.unauthorized || 'Phiên đăng nhập đã hết hạn hoặc bạn chưa đăng nhập.');
            return;
          }
          if (res.status === 403) {
            setError(n.errors?.forbidden || 'Bạn không có quyền xem nhật ký hệ thống (yêu cầu quyền quản trị viên).');
            return;
          }
          if (!res.ok) {
            setError(n.errors?.networkError || 'Không thể kết nối đến máy chủ.');
            return;
          }
          const data = await res.json();
          const rawLogs: Array<{
            id: number | string;
            timestamp: string;
            username: string;
            role?: string;
            action: string;
            target?: string | null;
            detail?: string | null;
          }> = data.logs || [];
          const mappedLogs: AuditLog[] = rawLogs.map(item => ({
            id: String(item.id),
            timestamp: item.timestamp,
            user: item.username,
            action: item.action,
            target: item.target || '-',
            details: item.detail || '-',
            ip: '-',
            result: '-',
            userAgent: '-'
          }));
          if (isMounted) {
            setLogs(mappedLogs);
            setTotal(data.total || 0);
            setPage(value => Math.min(value, Math.max(1, Math.ceil(data.total / rowsPerPage))));
          }
        }
      } catch {
        if (isMounted) {
          setError(n.errors?.networkError || 'Không thể kết nối đến máy chủ. Vui lòng thử lại sau.');
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchLogs();
    return () => {
      isMounted = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadKey, serverQuery, search, debouncedSearch]);

  const handleRetry = () => {
    clearPageCache();
    setLoading(true);
    setError(null);
    setReloadKey(k => k + 1);
  };

  const translateResult = (res: string) => (res === '-' ? '-' : (n.results as Record<string, string>)[res] || res);
  const translateTarget = (tgt: string) => {
    if (!tgt || tgt === '-') return '-';
    if (tgt === 'system') return n.system;
    const isVi = n.system === 'Hệ thống';
    if (tgt.startsWith('user:')) return `${isVi ? 'Người dùng' : 'User'}: ${tgt.slice(5)}`;
    if (/^alert:\d+$/.test(tgt)) return `${isVi ? 'Cảnh báo' : 'Alert'} #${tgt.slice(6)}`;
    if (/^camera:\d+$/.test(tgt)) return `Camera #${tgt.slice(7)}`;
    if (/^[a-f\d]{32}$/i.test(tgt)) return `${isVi ? 'Người nhận' : 'Recipient'} (…${tgt.slice(-4)})`;
    if (isVi) {
      return tgt
        .replace('Alert', 'Cảnh báo')
        .replace('Main Gate', 'Cổng chính')
        .replace('Warehouse', 'Nhà kho')
        .replace('Corridor', 'Hành lang')
        .replace('Parking', 'Bãi xe')
        .replace('Fire Dept Group', 'Nhóm PCCC')
        .replace('Director', 'Giám đốc')
        .replace('Night Guard', 'Bảo vệ ca đêm');
    } else {
      return tgt
        .replace('Cảnh báo', 'Alert')
        .replace('Cổng chính', 'Main Gate')
        .replace('Nhà kho', 'Warehouse')
        .replace('Hành lang', 'Corridor')
        .replace('Bãi xe', 'Parking')
        .replace('Nhóm PCCC', 'Fire Dept Group')
        .replace('Giám đốc', 'Director')
        .replace('Bảo vệ ca đêm', 'Night Guard');
    }
  };

  const formatTimestamp = (ts: string) => {
    try {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return ts;
      return format(d, 'dd/MM/yyyy HH:mm:ss');
    } catch {
      return ts;
    }
  };

  const filteredLogs = useMemo(() => {
    if (!isMockData) return logs;
    return logs.filter(log => {
      if (filterAction !== 'ALL' && log.action !== filterAction) return false;
      if (isMockData && filterResult !== 'ALL' && log.result !== filterResult) return false;

      if (dateFrom) {
        const fromDate = new Date(dateFrom);
        const logDate = new Date(log.timestamp);
        if (!isNaN(fromDate.getTime()) && !isNaN(logDate.getTime()) && logDate < fromDate) return false;
      }
      if (dateTo) {
        const to = new Date(dateTo);
        to.setHours(23, 59, 59, 999);
        const logDate = new Date(log.timestamp);
        if (!isNaN(to.getTime()) && !isNaN(logDate.getTime()) && logDate > to) return false;
      }

      if (debouncedSearch) {
        const q = normalizeSearchText(debouncedSearch);
        const searchStr = normalizeSearchText(`${log.user} ${log.fullName || ''} ${translateAction(log.action)} ${log.action} ${translateTarget(log.target)} ${log.ip} ${translateResult(log.result)} ${log.details || ''}`);
        if (!searchStr.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      const aVal = a[sortCol] || '';
      const bVal = b[sortCol] || '';
      if (aVal < bVal) return sortDesc ? 1 : -1;
      if (aVal > bVal) return sortDesc ? -1 : 1;
      return 0;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logs, debouncedSearch, filterAction, filterResult, dateFrom, dateTo, sortCol, sortDesc, n]);

  const paginatedLogs = useMemo(() => {
    if (!isMockData) return logs;
    const start = (page - 1) * rowsPerPage;
    return filteredLogs.slice(start, start + rowsPerPage);
  }, [logs, filteredLogs, page, rowsPerPage]);
  const totalRows = isMockData ? filteredLogs.length : total;

  const handleSort = (col: keyof AuditLog) => {
    if (!isMockData && (col === 'ip' || col === 'result')) return;
    setPage(1);
    if (sortCol === col) setSortDesc(!sortDesc);
    else { setSortCol(col); setSortDesc(true); }
  };

  const clearFilters = () => {
    setSearch(''); setFilterAction('ALL'); setFilterResult('ALL'); setDateFrom(''); setDateTo(''); setPage(1);
  };

  const handleExport = async () => {
    if (exporting || loading || search.trim() !== debouncedSearch) return;
    setExporting(true);
    try {
    let exported = filteredLogs;
    if (!isMockData) {
      exported = [];
      let watermark: number | undefined;
      for (let offset = 0; ; offset += 500) {
        const query = new URLSearchParams(serverQuery);
        query.set('limit', '500'); query.set('offset', String(offset));
        if (watermark !== undefined) query.set('max_id', String(watermark));
        const response = await authFetch(`${API_URL}/audit-log?${query}`);
        if (!response.ok) throw new Error('Audit export failed');
        const data = await response.json();
        watermark ??= data.max_id;
        exported.push(...data.logs.map((item: { id: number; timestamp: string; username: string; action: string; target: string; detail: string }) => ({
          id: String(item.id), timestamp: item.timestamp, user: item.username, action: item.action,
          target: item.target || '-', details: item.detail || '-', ip: '-', result: '-',
        })));
        if (!data.logs.length || offset + data.logs.length >= data.total) break;
      }
    }
    const headers = [n.cols.time, n.cols.user, n.cols.action, n.cols.target];
    const csvContent = exported.map(log => {
      let timeFormatted = log.timestamp;
      try {
        const d = new Date(log.timestamp);
        if (!isNaN(d.getTime())) {
          timeFormatted = format(d, 'yyyy-MM-dd HH:mm:ss');
        }
      } catch {
        // keep raw
      }
      return [
        timeFormatted,
        log.user,
        translateAction(log.action),
        translateTarget(log.target)
      ].map(field => `"${String(field).replace(/"/g, '""')}"`).join(',');
    });

    const csv = '\uFEFF' + [headers.join(','), ...csvContent].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'audit_log.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    } catch { setError(n.errors?.networkError || n.errors?.exportFailed); }
    finally { setExporting(false); }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">{n.title}</h1>
          <p className="text-slate-500 mt-2">{n.subtitle}</p>
        </div>
        <button disabled={exporting || loading || search.trim() !== debouncedSearch} onClick={handleExport} className="flex items-center gap-2 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 px-4 py-2 rounded-xl shadow-sm transition-colors font-medium">
          <Download className="w-4 h-4" /> {n.export}
        </button>
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col flex-1">
        {/* Filters */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/50 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[minmax(200px,1fr)_minmax(200px,240px)_180px_180px] gap-4 items-end">
          <div className="relative min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input type="text" placeholder={n.search} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} className="h-10 w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500 text-sm" />
          </div>

          <select value={filterAction} onChange={e => { setFilterAction(e.target.value); setPage(1); }} className="h-10 w-full min-w-0 p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-sky-500 outline-none">
            <option value="ALL">{n.filterAction} ({n.all || 'Tất cả'})</option>
            {actionOptions.map(act => (
              <option key={act} value={act}>{translateAction(act)}</option>
            ))}
          </select>

          {isMockData && (
            <select value={filterResult} onChange={e => { setFilterResult(e.target.value); setPage(1); }} className="h-10 w-full min-w-0 p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-sky-500 outline-none">
              <option value="ALL">{n.filterResult} ({n.all || 'Tất cả'})</option>
              <option value="success">{n.results.success}</option>
              <option value="failed">{n.results.failed}</option>
            </select>
          )}

          <label className="flex flex-col gap-1 text-sm text-slate-600 dark:text-slate-300">
            <span>{n.dateFromTitle}</span>
          <input type="date" max={dateTo || today} value={dateFrom} onChange={e => { const value = e.target.value; if (value && (value > today || (dateTo && value > dateTo))) return; setDateFrom(value); setPage(1); }} className="h-10 w-full min-w-0 p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 dark:[color-scheme:dark] outline-none" title={n.dateFromTitle} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-slate-600 dark:text-slate-300">
            <span>{n.dateToTitle}</span>
          <input type="date" min={dateFrom || undefined} max={today} value={dateTo} onChange={e => { const value = e.target.value; if (value && (value > today || (dateFrom && value < dateFrom))) return; setDateTo(value); setPage(1); }} className="h-10 w-full min-w-0 p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 dark:[color-scheme:dark] outline-none" title={n.dateToTitle} />
          </label>

          {(search || filterAction !== 'ALL' || (isMockData && filterResult !== 'ALL') || dateFrom || dateTo) && (
            <button onClick={clearFilters} className="flex items-center gap-1 text-slate-500 hover:text-red-500 text-sm font-medium px-2 h-10 sm:col-span-2 xl:col-span-4"><FilterX className="w-4 h-4" /> {n.clearFilters}</button>
          )}
        </div>

        {/* Table */}
        <div className="overflow-x-auto flex-1">
          <table className="w-full text-left border-collapse table-fixed min-w-[840px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 font-semibold">
                <th className="p-4 w-1/4 cursor-pointer hover:bg-slate-100" onClick={() => handleSort('timestamp')}>
                  <div className="flex items-center gap-1">{n.cols.time} {sortCol === 'timestamp' && (sortDesc ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />)}</div>
                </th>
                <th className="p-4 w-1/4 cursor-pointer hover:bg-slate-100" onClick={() => handleSort('user')}>
                  <div className="flex items-center gap-1">{n.cols.user} {sortCol === 'user' && (sortDesc ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />)}</div>
                </th>
                <th className="p-4 w-1/4 cursor-pointer hover:bg-slate-100" onClick={() => handleSort('action')}>
                  <div className="flex items-center gap-1">{n.cols.action} {sortCol === 'action' && (sortDesc ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />)}</div>
                </th>
                <th className="p-4 w-1/4">{n.cols.target}</th>
              </tr>
            </thead>
            <tbody className="[&_tr]:h-14 [&_td]:align-middle">
              {loading && logs.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-slate-100 animate-pulse">
                    <td className="p-4"><div className="h-4 bg-slate-200 rounded w-24"></div></td>
                    <td className="p-4"><div className="h-4 bg-slate-200 rounded w-20"></div></td>
                    <td className="p-4"><div className="h-4 bg-slate-200 rounded w-32"></div></td>
                    <td className="p-4"><div className="h-4 bg-slate-200 rounded w-20"></div></td>
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td colSpan={4} className="p-12 text-center">
                    <div className="max-w-md mx-auto flex flex-col items-center">
                      <AlertCircle className="w-10 h-10 text-red-500 mb-3" />
                      <p className="text-sm font-medium text-slate-800 mb-1">{error}</p>
                      <button
                        onClick={handleRetry}
                        className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 text-white hover:bg-slate-800 rounded-xl text-sm font-medium transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        {n.errors?.retry || 'Thử lại'}
                      </button>
                    </div>
                  </td>
                </tr>
              ) : paginatedLogs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-12 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center">
                      <FileText className="w-12 h-12 text-slate-200 mb-3" />
                      <p>{n.noData}</p>
                      <button onClick={clearFilters} className="mt-4 text-sky-600 font-medium hover:underline">{n.clearFilters}</button>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedLogs.map(log => (
                  <tr key={log.id} className="border-b border-slate-50 hover:bg-slate-50/50 transition-colors">
                    <td className="p-4 text-sm text-slate-600 whitespace-nowrap">{formatTimestamp(log.timestamp)}</td>
                    <td className="p-4 text-sm font-medium text-slate-800 break-words">
                      <div className="flex flex-col">
                        <span>{log.user}</span>
                        {log.fullName && <span className="text-xs text-slate-400 font-normal">{log.fullName}</span>}
                      </div>
                    </td>
                    <td className="p-4 text-sm font-medium text-sky-700 break-words">{translateAction(log.action)}</td>
                    <td className="p-4 text-sm text-slate-600 break-words" title={log.target}>{translateTarget(log.target)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-4 border-t border-slate-100 flex flex-wrap justify-between items-center gap-4 bg-white">
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <span>{n.rowsPerPage}:</span>
            <select value={rowsPerPage} onChange={e => { setRowsPerPage(Number(e.target.value)); setPage(1); }} className="border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 rounded p-1 outline-none">
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>
          <div className="flex gap-1">
            <button disabled={loading || page === 1} onClick={() => setPage(page - 1)} className="px-3 py-1 rounded border border-slate-200 text-slate-600 disabled:opacity-50 hover:bg-slate-50 text-sm font-medium">{n.previous}</button>
            <div className="px-3 py-1 text-sm text-slate-600 font-medium">{n.pageOf.replace('{page}', String(page)).replace('{total}', String(Math.max(1, Math.ceil(totalRows / rowsPerPage))))}</div>
            <button disabled={loading || page >= Math.ceil(totalRows / rowsPerPage)} onClick={() => setPage(page + 1)} className="px-3 py-1 rounded border border-slate-200 text-slate-600 disabled:opacity-50 hover:bg-slate-50 text-sm font-medium">{n.next}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
