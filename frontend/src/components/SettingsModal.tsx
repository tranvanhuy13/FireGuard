/* eslint-disable */
"use client";

import React, { useEffect, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { API_URL } from "../config";
import { authFetch } from "../lib/api/authFetch";
import { useAuth } from "../context/AuthContext";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const SettingsModal = ({ isOpen, onClose }: SettingsModalProps) => {
  const { language, t } = useLanguage();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const canTest = isAdmin || user?.role === "user";
  const [activeTab, setActiveTab] = useState<"zalo" | "telegram">(
    "zalo",
  );
  const [loading, setLoading] = useState(false);
  const [notificationStatus, setNotificationStatus] = useState<Record<string, {
    configured: boolean; enabled: boolean; state?: string; source: Record<string, string>;
  }>>({});
  const botStateLabel = (channel: string) => {
    const state = notificationStatus[channel];
    if (!state) return "";
    if (!state.configured) return language === "vi" ? "Chưa đủ token/chat ID" : "Missing token or chat ID";
    if (!state.enabled) return language === "vi" ? "Đang tắt — không gửi cảnh báo" : "Disabled — alerts will not be sent";
    return language === "vi" ? "Đang bật — đủ thông tin cấu hình" : "Enabled — credentials configured";
  };
  const fillTabs = (text: string) => text
    .replace("{accounts}", t.notifications.tabAccounts)
    .replace("{groups}", t.notifications.tabGroups);
  const [message, setMessage] = useState<{
    text: string;
    type: "success" | "error";
  } | null>(null);

  const [settings, setSettings] = useState({
    // Zalo
    zalo_enabled: "false",
    zalo_bot_token: "",
    public_base_url: "",

    // Telegram
    telegram_enabled: "false",
    telegram_bot_token: "",
  });

  useEffect(() => {
    if (isOpen && isAdmin) {
      fetchSettings();
    }
  }, [isOpen, isAdmin]);

  const fetchSettings = async () => {
    try {
      const res = await authFetch(`${API_URL}/settings`);
      if (res.ok) {
        const json = await res.json();
        setSettings((prev) => Object.fromEntries(
          Object.entries(prev).map(([key, value]) => [key, json.settings?.[key] ?? value]),
        ) as typeof prev);
        setNotificationStatus(json.notification_status || {});
      }
    } catch (error) {
      console.error("Failed to load settings", error);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value, type, checked } = e.target;
    setSettings((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? (checked ? "true" : "false") : value,
    }));
  };

  const handleSave = async () => {
    setLoading(true);
    setMessage(null);
    try {
      // Save only the bot fields owned by this modal.
      for (const [key, value] of Object.entries(settings)) {
        const channel = key.startsWith("zalo_") ? "zalo" : key.startsWith("telegram_") ? "telegram" : null;
        if (channel && ["environment", "recipients"].includes(notificationStatus[channel]?.source[key.slice(channel.length + 1)])) continue;
        const res = await authFetch(`${API_URL}/settings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ key, value }),
        });
        if (!res.ok) throw new Error(`Save failed (${res.status})`);
      }
      setMessage({ text: t.settings.saved, type: "success" });
    } catch (error) {
      setMessage({ text: t.settings.saveFailed, type: "error" });
    } finally {
      setLoading(false);
    }
  };

  const handleTest = async () => {
    setLoading(true);
    setMessage(null);
    try {
      const res = await authFetch(`${API_URL}/test-notification`, {
        method: "POST",
      });
      const json = await res.json();
      const outcomes = Object.entries(json.channels || {}).map(([channel, result]: [string, any]) => {
        const info = result.description || (result.fallback_reason
          ? (language === "vi" ? "Đã gửi văn bản thay ảnh" : "Text sent instead of photo") : "");
        return `${channel}: ${result.status}${result.error_code ? ` [${result.error_code}]` : ""}${info ? ` — ${info}` : ""}`;
      }).join("; ");
      if (res.ok && json.status === "ok") {
        setMessage({ text: `${t.settings.testSent} ${outcomes}`, type: "success" });
      } else {
        setMessage({
          text: t.settings.testFailedPrefix + (json.detail || json.message) + (outcomes ? ` (${outcomes})` : ""),
          type: "error",
        });
      }
    } catch (error) {
      setMessage({ text: t.settings.testConnectionFailed, type: "error" });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/60 dark:bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 border border-sky-100 dark:border-slate-800 rounded-2xl w-full max-w-2xl overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="p-6 border-b border-gray-100 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900">
          <h2 className="text-xl font-bold text-navy-900 dark:text-slate-100">{t.settings.title}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-navy-900 dark:text-slate-400 dark:hover:text-slate-100">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        {isAdmin ? (
          <>
            {/* Tabs */}
            <div className="flex border-b border-gray-100 dark:border-slate-800">
              <button
                onClick={() => setActiveTab("zalo")}
                className={`flex-1 py-3 text-sm font-medium transition-colors ${activeTab === "zalo" ? "bg-gray-50 dark:bg-white/5 text-navy-900 dark:text-white border-b-2 border-sky-500" : "text-gray-500 hover:text-navy-900 dark:text-gray-400 dark:hover:text-white"}`}
              >
                Zalo
              </button>
              <button
                onClick={() => setActiveTab("telegram")}
                className={`flex-1 py-3 text-sm font-medium transition-colors ${activeTab === "telegram" ? "bg-gray-50 dark:bg-white/5 text-navy-900 dark:text-white border-b-2 border-blue-500" : "text-gray-500 hover:text-navy-900 dark:text-gray-400 dark:hover:text-white"}`}
              >
                {t.settings.telegramTab}
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4">
              {message && (
                <div
                  className={`p-3 rounded text-sm ${message.type === "success" ? "bg-green-50 text-green-700 dark:bg-green-500/10 dark:text-green-400" : "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400"}`}
                >
                  {message.text}
                </div>
              )}

              {activeTab === "zalo" && (
                <div className="space-y-4 animate-in slide-in-from-left-4 fade-in duration-200">
                  <div className="flex items-center gap-3 mb-4">
                    <input
                      type="checkbox"
                      id="zalo_enabled"
                      name="zalo_enabled"
                      disabled={notificationStatus.zalo?.source.enabled === "environment"}
                      checked={settings.zalo_enabled === "true"}
                      onChange={handleChange}
                      className="w-4 h-4 rounded bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-sky-500 focus:ring-sky-500"
                    />
                    <label
                      htmlFor="zalo_enabled"
                      className="text-navy-900 dark:text-white text-sm font-medium"
                    >
                      {t.settings.enableZalo}
                    </label>
                  </div>

                  <div className="bg-sky-50 dark:bg-sky-500/10 p-3 rounded text-xs text-sky-700 dark:text-sky-300 mb-4 whitespace-pre-line">
                    {fillTabs(t.settings.zaloHelp)}
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs text-gray-500 uppercase">
                      {t.settings.botToken}
                    </label>
                    <input
                      type="password"
                      name="zalo_bot_token"
                      disabled={notificationStatus.zalo?.source.bot_token === "environment"}
                      value={settings.zalo_bot_token}
                      onChange={handleChange}
                      className="w-full bg-gray-50 dark:bg-black/20 border border-gray-200 dark:border-white/10 rounded px-3 py-2 text-gray-900 dark:text-white text-sm focus:border-sky-500 outline-none"
                      placeholder="12345689:abc-xyz"
                    />
                  </div>


                  <p className="text-xs text-gray-500">
                    {botStateLabel("zalo") ? `${botStateLabel("zalo")}. ` : null}
                    {t.settings.recipientHelp}{" "}
                    {notificationStatus.zalo && (language === "vi"
                      ? `Cấu hình: ${notificationStatus.zalo.configured ? "đầy đủ" : "chưa đầy đủ"}. Trường bị khóa lấy từ môi trường; chỉnh .env rồi khởi động lại backend. `
                      : `Credentials: ${notificationStatus.zalo.configured ? "configured" : "incomplete"}. Locked fields come from the environment; edit .env and restart the backend. `)}
                    {t.settings.zaloImageNote}
                  </p>
                </div>
              )}

              {activeTab === "telegram" && (
                <div className="space-y-4 animate-in slide-in-from-right-4 fade-in duration-200">
                  <div className="flex items-center gap-3 mb-4">
                    <input
                      type="checkbox"
                      id="telegram_enabled"
                      name="telegram_enabled"
                      disabled={notificationStatus.telegram?.source.enabled === "environment"}
                      checked={settings.telegram_enabled === "true"}
                      onChange={handleChange}
                      className="w-4 h-4 rounded bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-blue-500 focus:ring-blue-500"
                    />
                    <label
                      htmlFor="telegram_enabled"
                      className="text-navy-900 dark:text-white text-sm font-medium"
                    >
                      {t.settings.enableTelegram}
                    </label>
                  </div>

                  <div className="bg-blue-50 dark:bg-blue-500/10 p-3 rounded text-xs text-blue-700 dark:text-blue-300 mb-4 whitespace-pre-line">
                    {t.settings.telegramHelp}
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs text-gray-500 uppercase">
                      {t.settings.botToken}
                    </label>
                    <input
                      type="text"
                      name="telegram_bot_token"
                      disabled={notificationStatus.telegram?.source.bot_token === "environment"}
                      value={settings.telegram_bot_token}
                      onChange={handleChange}
                      className="w-full bg-gray-50 dark:bg-black/20 border border-gray-200 dark:border-white/10 rounded px-3 py-2 text-gray-900 dark:text-white text-sm focus:border-blue-500 outline-none"
                    />
                  </div>

                  {notificationStatus.telegram && <p className="text-xs text-gray-500">
                    {botStateLabel("telegram")}{". "}
                    {t.settings.recipientHelp}{" "}
                    {language === "vi"
                      ? `Cấu hình: ${notificationStatus.telegram.configured ? "đầy đủ" : "chưa đầy đủ"}. Trường bị khóa lấy từ môi trường; chỉnh .env rồi khởi động lại backend.`
                      : `Credentials: ${notificationStatus.telegram.configured ? "configured" : "incomplete"}. Locked fields come from the environment; edit .env and restart the backend.`}
                  </p>}
                </div>
              )}
            </div>
          </>
        ) : (
          <p className="p-6 text-sm text-gray-500 dark:text-gray-400">
            {t.settings.adminOnlyHint}
          </p>
        )}

        {/* Footer */}
        <div className="p-6 border-t border-gray-100 dark:border-slate-800 flex justify-end gap-3 bg-gray-50 dark:bg-black/20">
          {canTest && (
            <button
              onClick={handleTest}
              disabled={loading}
              className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-white rounded text-sm transition-colors disabled:opacity-50"
            >
              {t.settings.test}
            </button>
          )}
          {isAdmin && (
            <button
              onClick={handleSave}
              disabled={loading}
              className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white dark:bg-white dark:text-black dark:hover:bg-gray-200 rounded text-sm font-medium transition-colors disabled:opacity-50"
            >
              {t.settings.save}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default SettingsModal;
