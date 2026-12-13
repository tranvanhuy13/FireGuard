/* eslint-disable */
"use client";

import React, { useEffect, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { API_URL } from "../config";
import { startPolling, type LoadState } from "@/lib/dashboardConnection";
import { authFetch } from "../lib/api/authFetch";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
} from "recharts";

interface Stat {
  date: string;
  count: number;
  fireCount: number;
  smokeCount: number;
}

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white p-3 border border-slate-200 rounded-lg shadow-sm text-sm">
        <p className="text-slate-500 mb-2">{label}</p>
        {payload.map((entry: any, index: number) => (
          <div key={index} className="flex items-center gap-2 mb-1">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
            <span style={{ color: entry.color }}>
              {entry.name}: {entry.value}
            </span>
          </div>
        ))}
      </div>
    );
  }
  return null;
};

export type StatsSource = "all" | "camera" | "video";

const StatsChart = ({ onTodayCount }: { onTodayCount?: (count: number | null, source: StatsSource) => void }) => {
  const { t } = useLanguage();
  const [data, setData] = useState<Stat[]>([]);
  const [timeframe, setTimeframe] = useState<"week" | "month">("week");

  const [source, setSource] = useState<StatsSource>("all");
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const polling = startPolling<{ stats: Stat[]; today_count: number }>({
      url: `${API_URL}/stats?timeframe=${timeframe}&source=${source}`,
      interval: 30000,
      request: authFetch,
      onState: state => {
        setLoadState(state);
        if (state !== "ready") onTodayCount?.(null, source);
      },
      onData: json => {
        if (!Array.isArray(json.stats) || (!Number.isInteger(json.today_count) || json.today_count < 0) ||
            json.stats.some(row => typeof row.date !== "string" ||
              ![row.count, row.fireCount, row.smokeCount].every(value => Number.isInteger(value) && value >= 0))) {
          throw new Error("Invalid statistics response");
        }
        setData(json.stats);
        onTodayCount?.(json.today_count, source);
      },
    });
    const recover = () => { if (!document.hidden) polling.retry(); };
    window.addEventListener("online", recover);
    document.addEventListener("visibilitychange", recover);
    return () => {
      polling.dispose();
      window.removeEventListener("online", recover);
      document.removeEventListener("visibilitychange", recover);
    };
  }, [timeframe, source, reloadKey, onTodayCount]);

  return (
    <div className="@container w-full h-full">
      <div className="w-full h-full px-3 py-2 bg-white flex flex-col">
      <div className="flex flex-wrap @[650px]:flex-nowrap @[650px]:items-center items-start justify-between mb-1 gap-x-2 gap-y-1 min-w-0">
        <h3
          className="text-navy-900 text-sm font-bold truncate min-w-0 @[480px]:shrink @[650px]:shrink"
          title={timeframe === "week" ? t.stats.days7 : t.stats.days30}
        >
          {timeframe === "week" ? t.stats.days7 : t.stats.days30}
        </h3>
        <div className="flex items-center gap-x-2 text-[11px] shrink-0 text-slate-700 @max-[480px]:hidden order-last @[650px]:order-none">
          <span className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: "#ef4444" }} />
            <span>{t.alerts.fireDetected}</span>
          </span>
          <span className="flex items-center gap-1 shrink-0">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: "#f59e0b" }} />
            <span>{t.alerts.smokeDetected}</span>
          </span>
        </div>
        <select aria-label={t.stats.source} value={source}
          onChange={event => { setLoadState("loading"); onTodayCount?.(null, event.target.value as StatsSource); setSource(event.target.value as StatsSource); }}
          className="max-w-full min-w-0 rounded-lg border border-slate-200 bg-white p-1 text-[11px] text-slate-700">
          <option value="all">{t.stats.allSources}</option>
          <option value="camera">{t.stats.cameraSource}</option>
          <option value="video">{t.stats.videoSource}</option>
        </select>
        <div className="flex gap-1 bg-gray-100 p-0.5 rounded-lg shrink-0 min-w-0 max-w-full">
          <button
            className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors truncate min-w-0 ${timeframe === "week" ? "bg-white text-navy-900 shadow-sm" : "text-gray-500 hover:text-navy-900"}`}
            title={t.stats.days7}
            onClick={() => { if (timeframe !== "week") { setLoadState("loading"); onTodayCount?.(null, source); setTimeframe("week"); } }}
          >
            {t.stats.days7}
          </button>
          <button
            className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors truncate min-w-0 ${timeframe === "month" ? "bg-white text-navy-900 shadow-sm" : "text-gray-500 hover:text-navy-900"}`}
            title={t.stats.days30}
            onClick={() => { if (timeframe !== "month") { setLoadState("loading"); onTodayCount?.(null, source); setTimeframe("month"); } }}
          >
            {t.stats.days30}
          </button>
        </div>
      </div>

      {loadState !== "ready" ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-sm text-slate-500" role="status">
          <span>{loadState === "loading" ? t.stats.loading : t.review.requestFailed}</span>
          {loadState !== "loading" && <button className="text-sky-600 underline" onClick={() => setReloadKey(key => key + 1)}>{t.auditLog.errors.retry}</button>}
        </div>
      ) : data.every(row => row.count === 0) ? (
        <div className="flex-1 flex flex-col items-center justify-center text-gray-400 gap-3">
          <div className="w-16 h-16 bg-sky-50 rounded-full flex items-center justify-center">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="32"
              height="32"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-sky-300"
            >
              <path d="M3 3v18h18" />
              <path d="M18 17V9" />
              <path d="M13 17V5" />
              <path d="M8 17v-3" />
            </svg>
          </div>
          <span className="text-sm font-medium">{t.stats.noDataInRange}</span>
        </div>
      ) : (
        <div className="flex-1 min-h-0 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data}
              margin={{ top: 2, right: 8, left: -25, bottom: 0 }}
            >
              <defs>
                <linearGradient id="colorFire" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="colorSmoke" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#f1f5f9"
                vertical={false}
              />
              <XAxis
                dataKey="date"
                tick={{ fill: "#64748b", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value) => value.split("-").slice(1).join("/")}
              />
              <YAxis allowDecimals={false}
                tick={{ fill: "#64748b", fontSize: 10 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                type="monotone"
                dataKey="fireCount"
                name={t.alerts.fireDetected || "Fire"}
                stroke="#ef4444"
                strokeWidth={2}
                dot={{ r: 2 }}
                fillOpacity={1}
                fill="url(#colorFire)"
              />
              <Area
                type="monotone"
                dataKey="smokeCount"
                name={t.alerts.smokeDetected || "Smoke"}
                stroke="#f59e0b"
                strokeWidth={2}
                dot={{ r: 2 }}
                fillOpacity={1}
                fill="url(#colorSmoke)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
      </div>
    </div>
  );
};

export default StatsChart;
