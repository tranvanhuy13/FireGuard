/* eslint-disable */
'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { motion } from 'framer-motion';
import { 
  LayoutDashboard, 
  BellRing, 
  Users, 
  History, 
  LogOut, 
  Menu, 
  X,
  Volume2,
  VolumeX,
  Globe,
  Camera,
  UserCircle,
  ShieldCheck,
  Settings
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { useAuth } from '@/context/AuthContext';
import { useLanguage } from '@/context/LanguageContext';
import { Button } from '@/components/ui/Button';
import { isMockData, isMockAuth } from '@/lib/api/client';
import { setupMockService } from '@/lib/api/mockService';
import ResizeHandle from '@/components/ResizeHandle';

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, logout, can, setUser, isLoading } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(256);
  const shellRef = React.useRef<HTMLDivElement>(null);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isOnline, setIsOnline] = useState(true);

  React.useEffect(() => {
    if (!isLoading && !user) {
      router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
    }
  }, [isLoading, user, pathname, router]);

  React.useEffect(() => {
    if (isMockData) {
      setupMockService();
    }
    setIsOnline(navigator.onLine);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isLoading || !user) {
    return (
      <div className="min-h-screen bg-navy-50 dark:bg-slate-950 flex">
        <div className="w-64 bg-white dark:bg-slate-900 border-r border-gray-200 dark:border-slate-800 animate-pulse hidden md:block"></div>
        <div className="flex-1 flex flex-col">
          <div className="h-16 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 animate-pulse"></div>
          <div className="flex-1 p-8">
             <div className="h-full bg-gray-200 dark:bg-slate-800 rounded-2xl animate-pulse"></div>
          </div>
        </div>
      </div>
    );
  }

  const navItems = [
    { name: t.dashboard.dashboard, href: '/dashboard', icon: <LayoutDashboard className="w-5 h-5" />, roles: ['user', 'admin'] },
    { name: t.dashboard.cameras, href: '/dashboard/cameras', icon: <Camera className="w-5 h-5" />, roles: ['user', 'admin'] },
    { name: t.dashboard.history || t.history.title, href: '/dashboard/history', icon: <History className="w-5 h-5" />, roles: ['user', 'admin'] },
    { name: t.dashboard.notifications, href: '/dashboard/notifications', icon: <BellRing className="w-5 h-5" />, roles: ['user', 'admin'] },
    { name: t.dashboard.profile, href: '/dashboard/profile', icon: <UserCircle className="w-5 h-5" />, roles: ['user', 'admin'] },
    { name: t.dashboard.users, href: '/dashboard/users', icon: <Users className="w-5 h-5" />, roles: ['admin'] },
    { name: t.dashboard.auditLog, href: '/dashboard/audit-log', icon: <ShieldCheck className="w-5 h-5" />, roles: ['admin'] },
    { name: t.dashboard.aiSettings, href: '/dashboard/ai-settings', icon: <Settings className="w-5 h-5" />, roles: ['admin'] },
  ];

  const visibleNavItems = navItems.filter(item => item.roles.includes(user.role));

  return (
    <div ref={shellRef} className="h-dvh overflow-hidden bg-navy-50 dark:bg-slate-950 flex transition-colors duration-200"
      style={{ '--sidebar-width': `${sidebarOpen ? sidebarWidth : 80}px` } as React.CSSProperties}>
      <aside id="dashboard-navigation" style={{ width: sidebarOpen ? sidebarWidth : 80 }} className={`fixed inset-y-0 left-0 z-40 bg-white dark:bg-slate-900 border-r border-gray-200 dark:border-slate-800 transition-transform duration-200 flex flex-col ${sidebarOpen ? '' : '-translate-x-full md:translate-x-0'}`}>
        <div className="h-16 flex items-center justify-center border-b border-gray-200 dark:border-slate-800">
          <Logo iconOnly={!sidebarOpen} variant="themed" />
          <button type="button" onClick={() => setSidebarOpen(false)} aria-label={t.dashboard.closeNavigation}
            className="md:hidden absolute right-2 top-5 rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        
        <nav className="flex-1 min-h-0 overflow-y-auto py-6 px-3 flex flex-col gap-2">
          {visibleNavItems.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link key={item.name} href={item.href}>
                <div className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors ${isActive ? 'bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-400 font-medium' : 'text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800'}`}>
                  {item.icon}
                  {sidebarOpen && <span className="font-medium">{item.name}</span>}
                </div>
              </Link>
            );
          })}
        </nav>

        <div className="p-4 border-t border-gray-200 dark:border-slate-800">
          <button onClick={logout} className="flex items-center gap-3 px-3 py-2 w-full text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg transition-colors">
            <LogOut className="w-5 h-5" />
            {sidebarOpen && <span className="font-medium">{t.dashboard.logout}</span>}
          </button>
        </div>
        {sidebarOpen && <ResizeHandle orientation="vertical" label={t.dashboard.resizeSidebar} value={sidebarWidth}
          min={200} max={360} onChange={setSidebarWidth} containerRef={shellRef} unit="pixels"
          controls="dashboard-navigation" className="hidden md:flex absolute right-0 top-0 h-full w-2" />}
      </aside>

      <main className="flex-1 min-w-0 flex flex-col md:ml-[var(--sidebar-width)]">
        <header className="h-16 shrink-0 bg-white dark:bg-slate-900 border-b border-gray-200 dark:border-slate-800 flex items-center justify-between px-4 lg:px-6 z-30 sticky top-0 transition-colors">
          <div className="flex items-center gap-4">
            <button onClick={() => setSidebarOpen(!sidebarOpen)} aria-label={t.dashboard.toggleNavigation} aria-expanded={sidebarOpen} className="text-gray-500 dark:text-slate-400 hover:text-navy-900 dark:hover:text-slate-100">
              <Menu className="w-5 h-5" />
            </button>
            <h2 className="text-lg font-semibold text-navy-900 dark:text-slate-100 hidden sm:block">
              {visibleNavItems.find(i => i.href === pathname)?.name || t.dashboard.dashboard}
            </h2>
          </div>
          
          <div className="flex items-center gap-3">
            <button 
              onClick={() => setSoundEnabled(!soundEnabled)}
              className="p-2 text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors"
              title={soundEnabled ? t.dashboard.muteAlerts : t.dashboard.unmuteAlerts}
            >
              {soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
            </button>
            
            <button 
              onClick={() => setLanguage(language === 'en' ? 'vi' : 'en')}
              className="flex items-center gap-1 p-2 text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 rounded-full transition-colors font-medium text-sm uppercase"
            >
              <Globe className="w-4 h-4" />
              {language}
            </button>

            {isMockData && isMockAuth && (
              <select
                className="text-sm border border-gray-300 dark:border-slate-700 rounded-md px-2 py-1 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200"
                value={user.role}
                onChange={(e) => setUser({ ...user, role: e.target.value as any })}
              >
                <option value="user">User</option>
                <option value="admin">Admin</option>
              </select>
            )}

            <div className={`px-2 py-1 rounded-full text-xs font-medium ${isOnline ? 'bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-400' : 'bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-400'}`}>
              {isOnline ? t.dashboard.networkOnline : t.dashboard.networkOfflineShort}
            </div>

            <div className="h-8 w-px bg-gray-200 dark:bg-slate-800 mx-2" />
            
            <Link href="/dashboard/profile" className="flex items-center gap-3 hover:opacity-90 transition-opacity">
              <div className="text-right hidden sm:block">
                <div className="text-sm font-semibold text-navy-900 dark:text-slate-100">{user.fullName || user.username}</div>
                <div className="text-xs text-gray-500 dark:text-slate-400 capitalize">
                  {user.role === 'admin' ? t.dashboard.roleAdmin : t.dashboard.roleUser}
                </div>
              </div>
              <div className="w-9 h-9 rounded-full bg-sky-100 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 flex items-center justify-center font-bold text-sm overflow-hidden shadow-sm">
                {(user as any).avatarUrl ? <img src={(user as any).avatarUrl} alt="Avatar" className="w-full h-full object-cover" /> : (user.fullName || user.username || "?").charAt(0).toUpperCase()}
              </div>
            </Link>
          </div>
        </header>

        {/* Page Content */}
        <div className="flex-1 min-h-0 p-3 lg:p-4 overflow-auto bg-navy-50 dark:bg-slate-950 transition-colors">
          {children}
        </div>
      </main>
    </div>
  );
}
