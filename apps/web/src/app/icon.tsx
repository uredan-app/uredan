import { ImageResponse } from "next/og";

import { Logo } from "@uredan/brand";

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
      <Logo appearance="day" size={64} variant="mark" />
    </div>,
    size
  );
}
