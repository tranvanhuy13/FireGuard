"use client";
import EvidenceImage from "@/components/EvidenceImage";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { getAuthHeader } from "../lib/api/client";
import { API_URL, WS_URL } from "../config";
import { authFetch } from "../lib/api/authFetch";
import { useLanguage } from "../context/LanguageContext";

interface Detection { class: string; confidence: number; bbox: number[] }
interface AnalysisEvent { time: number; class: string; confidence: number; snapshot: string }
interface BotDelivery { status: string; attempts?: number; description?: string; next_attempt_at?: number; target_count?: number; sent_count?: number }
interface Job {
  id: string; filename: string; status: "queued" | "processing" | "paused" | "done" | "error" | "cancelled";
  progress: number | null; duration: number | null; current_time: number; sample_fps: number;
  frames_analyzed: number; effective_fps: number; buffering: boolean; frame?: string | null;
  detections: Detection[]; confirmed: string[]; events: AnalysisEvent[];
  summary: Record<string, { samples: number; max_confidence: number; first_time: number }>;
  verdict: string | null; error: string | null;
  notification_pending?: number;
  notifications?: Record<string, Record<string, BotDelivery>>;
  notification_workers?: Record<string, boolean>;
  notifications_cancelled?: boolean;
}
const terminal = (status?: string) => ["done", "error", "cancelled"].includes(status ?? "");
const formatTime = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, "0")}:${Math.floor(seconds % 60).toString().padStart(2, "0")}`;
const button = "px-4 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-800 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white disabled:opacity-40 text-sm";

export default function VideoAnalysisModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { streamToken, refreshStreamToken } = useAuth();
  const { language, t } = useLanguage();
  const [notificationWatch, setNotificationWatch] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [sampleFps, setSampleFps] = useState("10");
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [lightbox, setLightbox] = useState<AnalysisEvent | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const jobRef = useRef<Job | null>(null);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const frameReceivedRef = useRef(0);
  const playbackErrorsRef = useRef({
    invalidPlaybackUpdate: t.videoAnalysis.invalidPlaybackUpdate,
    playbackUnavailable: t.videoAnalysis.playbackUnavailable,
    playbackDisconnected: t.videoAnalysis.playbackDisconnected,
  });
  const [waitingForFrame, setWaitingForFrame] = useState(false);
  const active = !!job && !terminal(job.status);

  useEffect(() => {
    playbackErrorsRef.current = {
      invalidPlaybackUpdate: t.videoAnalysis.invalidPlaybackUpdate,
      playbackUnavailable: t.videoAnalysis.playbackUnavailable,
      playbackDisconnected: t.videoAnalysis.playbackDisconnected,
    };
  }, [
    t.videoAnalysis.invalidPlaybackUpdate,
    t.videoAnalysis.playbackUnavailable,
    t.videoAnalysis.playbackDisconnected,
  ]);

  const watch = useCallback((id: string) => {
    generationRef.current += 1;
    jobRef.current = null;
    setJob(null);
    setConnected(false);
    const placeholder: Job = {
      id, filename: "", status: "queued", progress: 0, duration: null,
      current_time: 0, sample_fps: 10, frames_analyzed: 0, effective_fps: 0,
      buffering: false, detections: [], confirmed: [], events: [], summary: {},
      verdict: null, error: null,
    };
    jobRef.current = placeholder;
    setJob(placeholder);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      xhrRef.current?.abort();
      socketRef.current?.close();
      const current = jobRef.current;
      if (current && !terminal(current.status)) {
        void fetch(`${API_URL}/video-analysis/${current.id}/playback`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "pause" }), keepalive: true,
        }).catch(() => {});
      }
    };
  }, []);

  const jobId = job?.id;
  useEffect(() => {
    if (!isOpen || !jobId || !streamToken) return;
    const generation = generationRef.current;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;
    const connect = () => {
      setConnected(false);
      socket = new WebSocket(`${WS_URL}/ws/video-analysis/${jobId}?token=${encodeURIComponent(streamToken)}`);
      socketRef.current = socket;
      socket.onopen = () => { if (!disposed && generation === generationRef.current) { setConnected(true); setError(null); } };
      socket.onmessage = (event) => {
        if (disposed || generation !== generationRef.current) return;
        try {
          const next: Job = JSON.parse(event.data);
          const previous = jobRef.current;
          const merged = { ...next, frame: next.frame === undefined ? previous?.frame : next.frame };
          if (next.frame) frameReceivedRef.current = Date.now();
          jobRef.current = merged;
          setJob(merged);
        } catch { setError(playbackErrorsRef.current.invalidPlaybackUpdate); }
      };
      socket.onclose = (event) => {
        if (disposed || generation !== generationRef.current) return;
        setConnected(false);
        if (event.code === 1008) {
          if (event.reason === "Authentication required") void refreshStreamToken();
          setError(playbackErrorsRef.current.playbackUnavailable);
          return;
        }
        if (!terminal(jobRef.current?.status) || (jobRef.current?.notification_pending ?? 0) > 0) {
          setError(playbackErrorsRef.current.playbackDisconnected);
          retry = setTimeout(connect, 1500);
        }
      };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => { disposed = true; clearTimeout(retry); socket?.close(); };
  }, [isOpen, jobId, streamToken, refreshStreamToken, notificationWatch]);

  useEffect(() => {
    const timer = setInterval(() => {
      setWaitingForFrame(jobRef.current?.status === "processing" && Date.now() - frameReceivedRef.current > 1200);
    }, 300);
    return () => clearInterval(timer);
  }, []);

  const close = () => {
    xhrRef.current?.abort();
    const current = jobRef.current;
    if (current && !terminal(current.status)) {
      void fetch(`${API_URL}/video-analysis/${current.id}/playback`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "pause" }),
      }).catch(() => {});
    }
    onClose();
  };

  const start = () => {
    if (!file) return;
    setError(null); setJob(null); jobRef.current = null; setUploadPct(0);
    const form = new FormData();
    form.append("file", file); form.append("sample_fps", sampleFps);
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open("POST", `${API_URL}/video-analysis`);
    const authHeader = getAuthHeader();
    if (authHeader) xhr.setRequestHeader("Authorization", authHeader);
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) setUploadPct(Math.round(event.loaded / event.total * 100)); };
    xhr.onload = () => {
      xhrRef.current = null;
      if (!mountedRef.current) return;
      setUploadPct(null);
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status < 200 || xhr.status >= 300) throw new Error(data.detail ?? t.videoAnalysis.uploadFailed);
        frameReceivedRef.current = Date.now();
        watch(data.job_id);
      } catch (cause) { setError(cause instanceof Error ? cause.message : t.videoAnalysis.uploadFailed); }
    };
    xhr.onerror = () => { xhrRef.current = null; setUploadPct(null); setError(t.videoAnalysis.serverUnreachable); };
    xhr.onabort = () => { xhrRef.current = null; if (mountedRef.current) setUploadPct(null); };
    xhr.send(form);
  };

  const control = async (action: "pause" | "resume" | "restart" | "cancel") => {
    if (!jobId || controlling) return;
    const generation = generationRef.current;
    setControlling(true); setError(null);
    try {
      const response = await fetch(`${API_URL}/video-analysis/${jobId}/${action === "cancel" ? "cancel" : "playback"}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        ...(action !== "cancel" ? { body: JSON.stringify({ action }) } : {}),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail ?? t.videoAnalysis.playbackCommandFailed);
      if (!mountedRef.current || generation !== generationRef.current) return;
      if (action === "restart") watch(data.job_id);
    } catch (cause) { if (mountedRef.current) setError(cause instanceof Error ? cause.message : t.videoAnalysis.playbackCommandFailed); }
    finally { if (mountedRef.current) setControlling(false); }
  };

  const reset = () => {
    generationRef.current += 1;
    jobRef.current = null; socketRef.current?.close();
    setJob(null); setFile(null); setError(null); setLightbox(null);
  };

  const retryNotification = async (eventType: string, channel: string) => {
    if (!jobId || controlling) return;
    const generation = generationRef.current;
    setControlling(true); setError(null);
    try {
      const response = await authFetch(`${API_URL}/video-analysis/${jobId}/notifications/retry`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event_type: eventType, channel }),
      });
      const next = await response.json();
      if (!response.ok) throw new Error(next.detail || t.videoAnalysis.notificationRetryFailed);
      if (!mountedRef.current || generation !== generationRef.current) return;
      const merged = { ...next, frame: jobRef.current?.frame };
      jobRef.current = merged; setJob(merged);
      setNotificationWatch(value => value + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.videoAnalysis.notificationRetryFailed);
    } finally { setControlling(false); }
  };

  const deliveryLabel = (status: string) => {
    const labels: Record<string, string> = language === "vi" ? {
      queued: "Đang chờ", sending: "Đang gửi", retrying: "Đang chờ thử lại", sent: "Đã gửi",
      failed: "Gửi thất bại", disabled: "Bot đang tắt", unconfigured: "Thiếu cấu hình", cancelled: "Đã hủy",
    } : { queued: "Queued", sending: "Sending", retrying: "Waiting to retry", sent: "Sent",
      failed: "Failed", disabled: "Disabled", unconfigured: "Not configured", cancelled: "Cancelled" };
    return labels[status] || status;
  };

  const eventLabel = (name: string) => (
    name === "fire" ? t.notifications.fire : name === "smoke" ? t.notifications.smoke : name
  );

  if (!isOpen) return null;
  const events = job?.events ?? [];
  const buffering = active && job?.status === "processing" && (job.buffering || waitingForFrame);
  const confirmed = job?.confirmed ?? [];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-900/60 dark:bg-black/70 backdrop-blur-sm p-4">
      <section role="dialog" aria-modal="true" aria-label={t.camera.analyzeVideo} className="bg-white dark:bg-slate-900 text-gray-900 dark:text-white border border-sky-100 dark:border-white/10 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <header className="p-5 border-b border-gray-100 dark:border-white/10 flex justify-between gap-4">
          <div><h2 className="text-xl font-bold">{t.camera.analyzeVideo}</h2><p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.videoAnalysis.subtitle}</p></div>
          <button onClick={close} className={button} aria-label={t.videoAnalysis.closeAria}>{t.history.close}</button>
        </header>
        <div className="p-5 overflow-y-auto space-y-4">
          {error && <p role="alert" className="text-red-600 dark:text-red-400 text-sm">{error}</p>}
          {!job && uploadPct === null && <>
            <label className="block p-6 rounded-xl border border-dashed border-gray-300 dark:border-white/25 cursor-pointer text-sm">
              {t.videoAnalysis.chooseVideo}
              <input type="file" accept="video/*,.mkv,.avi,.wmv" className="block mt-3 w-full" onChange={(event) => {
                const selected = event.target.files?.[0];
                if (!selected) return;
                if (selected.size > 500 * 1024 * 1024) { setError(t.videoAnalysis.maxUploadSize); return; }
                setFile(selected); setError(null);
              }} />
            </label>
            <label className="block text-sm">{t.videoAnalysis.updatesPerSecond}
              <select value={sampleFps} onChange={(event) => setSampleFps(event.target.value)} className="ml-3 p-2 bg-gray-100 dark:bg-gray-900 rounded">
                <option value="5">5 FPS</option><option value="10">10 FPS</option><option value="15">15 FPS</option>
              </select>
            </label>
          </>}
          {uploadPct !== null && <p role="status">{t.videoAnalysis.uploadingPct.replace("{pct}", String(uploadPct))}</p>}
          {job && <>
            <div className="relative bg-black rounded-xl overflow-hidden aspect-video flex items-center justify-center">
              {job.frame ? (
                // eslint-disable-next-line @next/next/no-img-element -- WebSocket base64 data URL frames cannot use next/image optimization.
                <img
                  src={`data:image/jpeg;base64,${job.frame}`}
                  alt={t.videoAnalysis.analyzedFrameAlt.replace("{time}", formatTime(job.current_time ?? 0))}
                  className="w-full h-full object-contain"
                />
              ) : (
                <p className="text-gray-400">{job.status === "paused" ? t.videoAnalysis.paused : t.videoAnalysis.waitingFirstFrame}</p>
              )}
              <div className="absolute top-3 left-3 bg-black/80 text-white rounded px-3 py-2 text-xs" aria-live="polite">
                {job.status === "paused" ? t.videoAnalysis.paused : job.status === "done" ? t.videoAnalysis.playbackComplete : buffering ? t.videoAnalysis.bufferingSlow : job.status === "queued" ? t.videoAnalysis.queued : job.status === "processing" ? t.videoAnalysis.detecting : job.status}
                <span className="ml-3">{job.effective_fps ?? 0} FPS</span>
              </div>
              <div className="absolute bottom-3 left-3 flex gap-2">
                {confirmed.map(name => <span key={name} className={`rounded px-3 py-1 text-xs font-bold text-white ${name === "fire" ? "bg-red-600" : "bg-amber-600"}`}>{t.videoAnalysis.confirmedLabel.replace("{label}", eventLabel(name).toUpperCase())}</span>)}
              </div>
            </div>
            <div className="flex flex-wrap justify-between gap-3 text-sm text-gray-500 dark:text-gray-400">
              <span>{formatTime(job.current_time ?? 0)} / {job.duration ? formatTime(job.duration) : "--:--"}</span>
              <span>{t.videoAnalysis.framesChecked.replace("{count}", String(job.frames_analyzed ?? 0))} · {job.status === "error" ? language === "vi" ? "Phân tích thất bại" : "Analysis failed" : job.status === "cancelled" ? language === "vi" ? "Đã dừng" : "Stopped" : active ? connected ? t.videoAnalysis.connected : t.videoAnalysis.connecting : t.videoAnalysis.finished}</span>
            </div>
            <progress className="w-full h-2 accent-amber-500" max={1} value={job.progress ?? undefined} aria-label={t.videoAnalysis.progressAria} />
            <div className="flex flex-wrap gap-2">
              {active && <button className={button} disabled={controlling} onClick={() => control(job.status === "paused" ? "resume" : "pause")}>{job.status === "paused" ? t.videoAnalysis.play : t.videoAnalysis.pause}</button>}
              <button className={button} disabled={controlling} onClick={() => control("restart")}>{t.videoAnalysis.restart}</button>
              {(active || (job.notification_pending ?? 0) > 0) && <button className={button} disabled={controlling} onClick={() => control("cancel")}>{t.videoAnalysis.stop}</button>}
            </div>
            {Object.keys(job.notifications ?? {}).length > 0 && <section className="p-3 bg-gray-50 dark:bg-white/5 rounded-lg text-sm space-y-2" aria-live="polite">
              <h3>{language === "vi" ? "Thông báo Zalo / Telegram" : "Zalo / Telegram notifications"}</h3>
              {Object.entries(job.notification_workers ?? {}).filter(([, alive]) => !alive).map(([channel]) =>
                <p key={channel} className="text-red-600 dark:text-red-400">{channel}: {language === "vi" ? "Bộ gửi đang dừng. Thử lại để khởi động lại bộ gửi." : "Delivery worker stopped. Retry to restart delivery."}</p>)}
              {(job.notification_pending ?? 0) > 0 && <p className="text-amber-700 dark:text-amber-300">
                {language === "vi" ? "Thông báo vẫn đang được xử lý, kể cả khi video đã kết thúc." : "Notifications are still processing, even if playback has finished."}
              </p>}
              {Object.entries(job.notifications ?? {}).map(([eventType, channels]) => <div key={eventType} className="space-y-1">
                {Object.entries(channels).map(([channel, delivery]) => <div key={channel} className="flex flex-wrap items-center gap-2">
                  <span>{eventLabel(eventType).toUpperCase()} · {channel}: {deliveryLabel(delivery.status)}</span>
                  {delivery.target_count !== undefined && <span className="text-gray-500 dark:text-gray-400">{t.videoAnalysis.recipientsCount.replace("{sent}", String(delivery.sent_count ?? 0)).replace("{total}", String(delivery.target_count))}</span>}
                  {!!delivery.attempts && <span className="text-gray-500 dark:text-gray-400">{t.videoAnalysis.attemptCount.replace("{count}", String(delivery.attempts))}</span>}
                  {delivery.description && delivery.status !== "sent" && <span className="text-gray-500 dark:text-gray-400">— {delivery.description}</span>}
                  {["failed", "disabled", "unconfigured"].includes(delivery.status) && !job.notifications_cancelled && job.status !== "cancelled" && <button className={button} disabled={controlling} onClick={() => retryNotification(eventType, channel)}>
                    {language === "vi" ? "Thử lại kênh này" : "Retry this channel"}
                  </button>}
                </div>)}
              </div>)}
            </section>}
            {!!job.detections?.length && <p className="text-sm text-amber-700 dark:text-amber-300">{Array.from(new Set(job.detections.map(d => d.class))).map(name => {
              const confidence = Math.max(...job.detections.filter(d => d.class === name).map(d => d.confidence));
              const base = t.videoAnalysis.detectionConfidence.replace("{label}", eventLabel(name)).replace("{confidence}", (confidence * 100).toFixed(0));
              return confirmed.includes(name) ? base : `${base} ${t.videoAnalysis.confirming}`;
            }).join(" · ")}</p>}
            {job.status === "error" && <p role="alert" className="text-red-600 dark:text-red-400">{job.error}</p>}
            {job.status === "done" && <div className="p-3 bg-gray-50 dark:bg-white/5 rounded-lg text-sm">
              {Object.keys(job.summary ?? {}).length ? Object.entries(job.summary).map(([name, info]) => <p key={name}>{t.videoAnalysis.summaryItem.replace("{label}", eventLabel(name).toUpperCase()).replace("{time}", formatTime(info.first_time)).replace("{confidence}", (info.max_confidence * 100).toFixed(1))}</p>) : t.videoAnalysis.noConfirmed}
            </div>}
            {events.length > 0 && <div><h3 className="text-sm mb-2">{t.videoAnalysis.timelineTitle}</h3>
              <div className="flex gap-3 overflow-x-auto pb-2">{events.map((event, index) => <button key={index} onClick={() => setLightbox(event)} className="shrink-0 w-36 text-left rounded-lg overflow-hidden border border-gray-200 dark:border-white/15">
                <EvidenceImage snapshot={event.snapshot} alt={t.videoAnalysis.evidenceAlt.replace("{label}", eventLabel(event.class))} className="w-full h-20 object-cover" />
                <span className="block p-2 text-xs">{formatTime(event.time)} · {eventLabel(event.class)} {(event.confidence * 100).toFixed(0)}%</span>
              </button>)}</div>
            </div>}
          </>}
        </div>
        <footer className="p-5 border-t border-gray-100 dark:border-white/10 flex justify-end gap-3">
          {uploadPct !== null ? <button className={button} onClick={() => xhrRef.current?.abort()}>{t.videoAnalysis.cancelUpload}</button> : !job ? <button className={button} disabled={!file} onClick={start}>{t.videoAnalysis.uploadAndPlay}</button> : terminal(job.status) ? <button className={button} onClick={reset}>{t.videoAnalysis.analyzeAnother}</button> : null}
        </footer>
      </section>
      {lightbox && <button className="fixed inset-0 z-[60] bg-black/95 p-6 flex flex-col items-center justify-center" onClick={() => setLightbox(null)} aria-label={t.videoAnalysis.closeEvidenceAria}>
        <EvidenceImage snapshot={lightbox.snapshot} alt={t.videoAnalysis.lightboxAlt.replace("{label}", eventLabel(lightbox.class)).replace("{time}", formatTime(lightbox.time))} className="max-w-full max-h-[80vh] object-contain" />
        <span className="text-white mt-3">{t.videoAnalysis.lightboxCaption.replace("{time}", formatTime(lightbox.time)).replace("{label}", eventLabel(lightbox.class))}</span>
      </button>}
    </div>
  );
}
