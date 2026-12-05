/* eslint-disable */
'use client';

import React, { useEffect, useRef, useState } from 'react';
import RequireRole from '@/components/RequireRole';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { Trash2, UserCheck, UserX } from 'lucide-react';
import { API_URL } from '@/config';
import { isMockData } from '@/lib/api/client';

export default function UsersPage() {
  const { user: currentUser } = useAuth();
  const { t } = useLanguage();

  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const deletePending = useRef(false);

  const handleDelete = async () => {
    if (!deleteTarget || deletePending.current) return;
    deletePending.current = true;
    setDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch(`${isMockData ? '' : API_URL}/users/${deleteTarget.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(t.pages.users.deleteFailed);
      setUsers(previous => previous.filter(u => String(u.id) !== String(deleteTarget.id)));
      setDeleteTarget(null);
    } catch {
      setDeleteError(t.pages.users.deleteFailed);
    } finally {
      deletePending.current = false;
      setDeleting(false);
    }
  };

  const fetchUsers = async () => {
    if (currentUser?.role !== "admin") return;
    try {
      const res = await fetch(isMockData ? '/users' : `${API_URL}/users`);
      if (!res.ok) throw new Error("Could not fetch users");
      const data = await res.json();
      setUsers(data.users || []);
    } catch (err) {
      setError(t.pages?.common?.error || 'Error fetching users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, [currentUser?.role]);

  const handleUpdate = async (userId: string, updates: any) => {
    try {
      const res = await fetch(`${isMockData ? "" : API_URL}/users/${userId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      if (res.ok) {
        fetchUsers();
      } else {
        const data = await res.json();
        setError(data.detail || t.pages.users.updateFailed);
      }
    } catch (err) {
      alert(t.pages?.common?.error || 'Update failed');
    }
  };

  const isLastAdmin = (userId: string) => {
    const adminCount = users.filter(u => u.role === 'admin' && u.status === 'active').length;
    const targetUser = users.find(u => u.id === userId);
    return adminCount <= 1 && targetUser?.role === 'admin' && targetUser?.status === 'active';
  };

  const handleRoleChange = (userId: string, newRole: string) => {
    if (userId === currentUser?.id || (isLastAdmin(userId) && newRole !== 'admin')) {
      alert(t.pages?.users?.demoteError || 'Cannot demote or block the last admin or yourself.');
      return;
    }
    handleUpdate(userId, { role: newRole });
  };

  const handleToggleStatus = (userId: string, currentStatus: string) => {
    if (userId === currentUser?.id || (isLastAdmin(userId) && currentStatus === 'active')) {
      alert(t.pages?.users?.demoteError || 'Cannot demote or block the last admin or yourself.');
      return;
    }
    handleUpdate(userId, { status: currentStatus === 'active' ? 'blocked' : 'active' });
  };

  const getStatusLabel = (status: string) => {
    const statusLabels: Record<string, string | undefined> = {
      active: t.pages?.users?.statusActive,
      pending: t.pages?.users?.statusPending,
      blocked: t.pages?.users?.statusBlocked,
    };
    return statusLabels[status] ?? status;
  };

  if (loading) return <RequireRole roles={['admin']}><div className="p-8 text-center">{t.pages?.common?.loading || 'Loading...'}</div></RequireRole>;

  return (
    <RequireRole roles={['admin']}>
      <div className="space-y-6">
        <div className="flex justify-between items-center">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t.pages?.users?.title || 'Users Management'}</h1>
        </div>
        
        {error && <div className="p-4 bg-red-50 text-red-600 rounded-lg">{error}</div>}

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="p-4 font-medium text-gray-600">{t.pages?.users?.name || 'Name'}</th>
                  <th className="p-4 font-medium text-gray-600">{t.pages?.users?.username || 'Username'}</th>
                  <th className="p-4 font-medium text-gray-600">{t.pages?.users?.role || 'Role'}</th>
                  <th className="p-4 font-medium text-gray-600">{t.pages?.users?.status || 'Status'}</th>
                  <th className="p-4 font-medium text-gray-600 text-right">{t.pages?.cameras?.actions || 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {users.map(u => (
                  <tr key={u.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="p-4 font-medium text-gray-900">
                      {u.name} {u.username === currentUser?.username && <span className="text-sky-600 text-sm font-normal ml-2">{t.pages.users.youBadge}</span>}
                    </td>
                    <td className="p-4 text-gray-600">{u.username}</td>
                    <td className="p-4">
                      <select 
                        value={u.role}
                        onChange={(e) => handleRoleChange(u.id, e.target.value)}
                        disabled={deleteTarget !== null || u.username === currentUser?.username}
                        className="border rounded p-1 text-sm bg-white text-gray-700 disabled:opacity-50 disabled:bg-gray-100"
                      >
                        <option value="user">{t.dashboard?.roleUser || 'User'}</option>

                        <option value="admin">{t.dashboard?.roleAdmin || 'Admin'}</option>
                      </select>
                    </td>
                    <td className="p-4">
                      <span
                        data-status={u.status}
                        className={`px-2 py-1 rounded-full text-xs font-medium ${u.status === 'active' ? 'bg-green-100 text-green-700' : u.status === 'pending' ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-700'}`}
                      >
                        {getStatusLabel(u.status)}
                      </span>
                    </td>
                    <td className="p-4 text-right">
                      <button 
                        onClick={() => handleToggleStatus(u.id, u.status)}
                        disabled={deleteTarget !== null || u.username === currentUser?.username}
                        className={`p-2 rounded-lg transition-colors disabled:opacity-50 ${u.status === 'active' ? 'text-red-600 hover:bg-red-50' : 'text-green-600 hover:bg-green-50'}`}
                        title={u.status === 'active' ? (t.pages?.users?.block || 'Block') : (t.pages?.users?.unblock || 'Unblock')}
                      >
                        {u.status === 'active' ? <UserX className="w-5 h-5" /> : <UserCheck className="w-5 h-5" />}
                      </button>
                      <button
                        onClick={() => { setDeleteError(''); setDeleteTarget(u); }}
                        disabled={deleteTarget !== null || u.username === currentUser?.username || isLastAdmin(u.id)}
                        className="p-2 rounded-lg text-red-600 hover:bg-red-50 disabled:opacity-50"
                        aria-label={`${t.pages.users.deleteUser}: ${u.username}`}
                        title={t.pages.users.deleteUser}
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {deleteTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <section role="dialog" aria-modal="true" aria-labelledby="delete-user-title" aria-describedby="delete-user-description"
              className="w-full max-w-md rounded-xl bg-white dark:bg-slate-900 p-6 shadow-xl text-gray-900 dark:text-slate-100"
              onKeyDown={event => {
                if (event.key === 'Escape' && !deletePending.current) setDeleteTarget(null);
                if (event.key === 'Tab') {
                  const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
                  const first = buttons[0], last = buttons[buttons.length - 1];
                  if (!first) { event.preventDefault(); return; }
                  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
                  if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
                }
              }}>
              <h2 id="delete-user-title" className="text-lg font-semibold">{t.pages.users.deleteUser}</h2>
              <p id="delete-user-description" className="mt-3 text-sm">{t.pages.users.deleteConfirm.replace('{username}', deleteTarget.username)}</p>
              {deleteError && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{deleteError}</p>}
              <div className="mt-6 flex justify-end gap-3">
                <button autoFocus disabled={deleting} onClick={() => setDeleteTarget(null)} className="rounded-lg border px-4 py-2 disabled:opacity-50">{t.pages.common.cancel}</button>
                <button disabled={deleting} onClick={handleDelete} className="rounded-lg bg-red-600 px-4 py-2 text-white hover:bg-red-700 disabled:opacity-50">{deleting ? t.pages.users.deleting : t.pages.users.deleteUser}</button>
              </div>
            </section>
          </div>
        )}
      </div>
    </RequireRole>
  );
}
