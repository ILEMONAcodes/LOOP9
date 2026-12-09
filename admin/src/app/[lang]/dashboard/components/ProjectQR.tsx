"use client";

import React, { useEffect, useState, useCallback } from "react";
import QRCode from "qrcode";
import { buttonClass } from "./ui";

/** Deep link the generated QR encodes; the mobile app owns the `counted-tech` scheme. */
export function projectDeepLink(projectId: string): string {
  return `counted-tech://project/${projectId}`;
}

export interface ProjectQRProps {
  projectId: string;
  projectName: string;
  projectCode?: string;
  shareLabel?: string;
  labels?: {
    share?: string;
    copyLink?: string;
    copied?: string;
    copyCode?: string;
    download?: string;
    print?: string;
  };
}

/**
 * QR code for a project, rendered as a high-res code with full action capabilities:
 * - Native Web Share (navigator.share)
 * - Copy Deep Link & Copy Project Code
 * - Download PNG
 * - Print QR Sheet
 */
export function ProjectQR({
  projectId,
  projectName,
  projectCode,
  shareLabel,
  labels,
}: ProjectQRProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const deepLink = projectDeepLink(projectId);

  const tShare = labels?.share || shareLabel || "Share QR code";
  const tCopy = labels?.copyLink || "Copy link";
  const tCopied = labels?.copied || "Copied!";
  const tCopyCode = labels?.copyCode || "Copy Code";
  const tDownload = labels?.download || "Download PNG";
  const tPrint = labels?.print || "Print";

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(deepLink, {
      width: 320,
      margin: 2,
      color: {
        dark: "#1e293b",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [deepLink]);

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(deepLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
      const input = document.createElement("input");
      input.value = deepLink;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, [deepLink]);

  const handleCopyCode = useCallback(async () => {
    if (!projectCode) return;
    try {
      await navigator.clipboard.writeText(projectCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      const input = document.createElement("input");
      input.value = projectCode;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    }
  }, [projectCode]);

  const handleShare = useCallback(async () => {
    if (!dataUrl) return;
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        // Try sharing file + text if supported
        try {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          const file = new File([blob], `${projectName || "project"}-qr.png`, {
            type: "image/png",
          });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: projectName,
              text: projectCode
                ? `Project QR & Code: ${projectCode} for ${projectName}`
                : `Project QR code for ${projectName}`,
              files: [file],
            });
            return;
          }
        } catch {
          // File share not supported, fallback to url share
        }

        await navigator.share({
          title: projectName,
          text: projectCode
            ? `Open ${projectName} in Counted-Tech (Code: ${projectCode})`
            : `Open ${projectName} in Counted-Tech`,
          url: deepLink,
        });
        return;
      }
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
    }
    // Fallback: trigger copy link
    handleCopyLink();
  }, [dataUrl, projectName, projectCode, deepLink, handleCopyLink]);

  const handlePrint = useCallback(() => {
    if (!dataUrl) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${projectName} - QR Code & Registration</title>
          <style>
            body {
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              min-height: 90vh;
              margin: 0;
              padding: 20px;
              color: #0f172a;
              text-align: center;
            }
            .card {
              border: 2px dashed #94a3b8;
              border-radius: 20px;
              padding: 36px 48px;
              max-width: 440px;
            }
            h1 { font-size: 24px; margin: 0 0 8px; font-weight: 800; }
            .code-box {
              display: inline-block;
              margin: 10px 0 16px;
              padding: 8px 18px;
              background: #f1f5f9;
              border: 1px solid #cbd5e1;
              border-radius: 10px;
              font-size: 18px;
              font-weight: 800;
              font-family: monospace;
              letter-spacing: 2.5px;
              color: #1e293b;
            }
            p { font-size: 13px; color: #64748b; margin: 4px 0 20px; line-height: 1.5; }
            img { border-radius: 16px; width: 240px; height: 240px; }
            .link { font-size: 11px; font-family: monospace; color: #64748b; margin-top: 16px; word-break: break-all; }
            @media print {
              body { margin: 0; }
              .card { border: none; }
            }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>${projectName}</h1>
            ${
              projectCode
                ? `<div class="code-box">Code: ${projectCode}</div>`
                : ""
            }
            <p>Scan with Counted-Tech mobile app or enter the project code during registration to join this project automatically.</p>
            <img src="${dataUrl}" alt="QR code" />
            <div class="link">${deepLink}</div>
          </div>
          <script>
            window.onload = function() {
              window.print();
              setTimeout(() => window.close(), 500);
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  }, [dataUrl, projectName, projectCode, deepLink]);

  if (!dataUrl) {
    return (
      <div
        className="w-[220px] h-[220px] rounded-2xl bg-gray-100 animate-pulse"
        aria-hidden="true"
      />
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 w-full max-w-xs mx-auto">
      {/* QR Code Container with subtle frame & Project Code Pill */}
      <div className="p-3 bg-white rounded-2xl border border-gray-100 shadow-sm flex flex-col items-center justify-center w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={dataUrl}
          alt={`QR code: ${projectName}`}
          width={220}
          height={220}
          className="rounded-xl"
        />

        {projectCode && (
          <div className="mt-3 w-full flex items-center justify-between gap-2 px-3 py-1.5 bg-gray-50 border border-gray-200/80 rounded-xl">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                Code:
              </span>
              <span className="font-mono font-bold text-sm text-[#1e293b] tracking-wider truncate">
                {projectCode}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="text-xs font-semibold text-[#3c6ee6] hover:text-[#2d55b8] transition-colors cursor-pointer shrink-0"
            >
              {copiedCode ? tCopied : tCopyCode}
            </button>
          </div>
        )}
      </div>

      {/* Action Button Grid */}
      <div className="flex flex-wrap items-center justify-center gap-2 w-full">
        {/* Primary Share Button */}
        <button
          type="button"
          onClick={handleShare}
          className={`${buttonClass.primary} py-2 px-4 text-xs font-semibold`}
          title={tShare}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
          </svg>
          <span>{tShare}</span>
        </button>

        {/* Copy Link Button */}
        <button
          type="button"
          onClick={handleCopyLink}
          className={`${buttonClass.secondary} py-2 px-3 text-xs`}
          title={tCopy}
        >
          {copied ? (
            <>
              <svg className="w-4 h-4 text-green-600" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <span className="text-green-600">{tCopied}</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
              </svg>
              <span>{tCopy}</span>
            </>
          )}
        </button>

        {/* Download PNG Button */}
        <a
          href={dataUrl}
          download={`${projectName || "project"}-qr.png`}
          className={`${buttonClass.secondary} py-2 px-3 text-xs inline-flex items-center gap-1.5`}
          title={tDownload}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
          </svg>
          <span>{tDownload}</span>
        </a>

        {/* Print Button */}
        <button
          type="button"
          onClick={handlePrint}
          className={`${buttonClass.secondary} py-2 px-3 text-xs`}
          title={tPrint}
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4H9v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
          </svg>
          <span>{tPrint}</span>
        </button>
      </div>
    </div>
  );
}
