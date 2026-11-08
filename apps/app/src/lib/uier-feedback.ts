import { notifications } from "@uredan/ui";

/** UIER's documented custom-button adapter; its React package is not published. */
export function openUierFeedback(): void {
  window.dispatchEvent(new Event("uier:open-feedback"));
  if (document.getElementById("uredan-uier-feedback")) return;

  const script = document.createElement("script");
  script.id = "uredan-uier-feedback";
  script.src = "https://uier.io/toolbar.js";
  script.async = true;
  script.dataset.uierMode = "feedback";
  script.dataset.uierProject = "8WJzlra5SC8zR3J_vliGb";
  script.onerror = () => {
    script.remove();
    notifications.error("Feedback could not be loaded", {
      description: "Please check your connection and try again."
    });
  };
  document.body.appendChild(script);
}
