import { ImageResponse } from "next/og";

import { getThemeFaviconDataUrl } from "@uredan/brand";

export const alt = "Uredan — Make today fit. Keep everything else close.";
export const size = {
  width: 1200,
  height: 630
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        alignItems: "center",
        background: "#fafaf9",
        color: "#0c0a09",
        display: "flex",
        height: "100%",
        justifyContent: "center",
        padding: "72px",
        width: "100%"
      }}
    >
      <div
        style={{
          alignItems: "flex-start",
          background: "#ffffff",
          border: "1px solid #e7e5e4",
          borderRadius: "28px",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          justifyContent: "space-between",
          padding: "58px 64px",
          width: "100%"
        }}
      >
        <div
          style={{
            alignItems: "center",
            display: "flex",
            fontSize: 44,
            fontWeight: 600,
            gap: 20,
            letterSpacing: "-1px"
          }}
        >
          <img src={getThemeFaviconDataUrl("neutral", "sunset")} width={68} height={68} alt="" />
          uredan
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            maxWidth: "870px"
          }}
        >
          <div
            style={{
              fontSize: 70,
              fontWeight: 600,
              letterSpacing: "-3.8px",
              lineHeight: 1.04
            }}
          >
            Make today fit. Keep everything else close.
          </div>
          <div
            style={{
              color: "#78716c",
              fontSize: 27,
              marginTop: 28
            }}
          >
            A calm daily planner for what belongs now.
          </div>
        </div>
      </div>
    </div>,
    size
  );
}
