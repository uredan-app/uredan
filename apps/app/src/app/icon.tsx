import { ImageResponse } from "next/og";

export const size = {
  width: 64,
  height: 64
};

export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    <div
      style={{
        width: "64px",
        height: "64px",
        padding: "2px",
        display: "flex",
        background: "white"
      }}
    >
      <div
        style={{
          width: "60px",
          height: "60px",
          display: "flex",
          borderRadius: "999px",
          background:
            "radial-gradient(circle at 68% 28%, #fff3a8 0%, #55d8ee 28%, #3ca7f2 62%, #5376ee 100%)"
        }}
      />
    </div>,
    size
  );
}
