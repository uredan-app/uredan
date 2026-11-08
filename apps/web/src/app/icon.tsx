import { ImageResponse } from "next/og";

import { getThemeFaviconDataUrl } from "@uredan/brand";

export const size = {
  width: 64,
  height: 64
};

export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    <div
      style={{
        alignItems: "center",
        background: "#ffffff",
        display: "flex",
        height: "100%",
        justifyContent: "center",
        width: "100%"
      }}
    >
      <img src={getThemeFaviconDataUrl("neutral", "day")} width={64} height={64} alt="" />
    </div>,
    size
  );
}
