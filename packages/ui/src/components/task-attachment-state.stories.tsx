import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, within } from "storybook/test";

import { TaskAttachmentState } from "./task-attachment-state";

const meta = {
  title: "Product/TaskAttachmentState",
  component: TaskAttachmentState,
  args: { state: "pending" },
  decorators: [
    (Story) => (
      <div className="flex w-[min(18rem,calc(100vw-2rem))] items-center gap-2 rounded-lg border border-border p-2">
        <span className="min-w-0 flex-1 truncate text-xs">garden-plan.pdf</span>
        <Story />
      </div>
    )
  ]
} satisfies Meta<typeof TaskAttachmentState>;

export default meta;
type Story = StoryObj<typeof meta>;

const REDUCED_MOTION_QUERY = /prefers-reduced-motion:\s*reduce/;

function cssRulesOf(rule: CSSRule): CSSRuleList | null {
  return "cssRules" in rule ? (rule as CSSGroupingRule).cssRules : null;
}

function matchesSelector(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

/**
 * Whether a loaded stylesheet turns off the element's animation under
 * `prefers-reduced-motion: reduce`. Tailwind 4 nests the media query inside the class rule, and a
 * build may flatten it, so the walk accepts both shapes.
 */
function hasReducedMotionStop(element: Element): boolean {
  const walk = (rules: CSSRuleList, matched: boolean, reduced: boolean): boolean => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        const inReduced = reduced || REDUCED_MOTION_QUERY.test(rule.media.mediaText);
        if (walk(rule.cssRules, matched, inReduced)) return true;
        continue;
      }
      if (rule instanceof CSSStyleRule) {
        const ruleMatches = matched || matchesSelector(element, rule.selectorText);
        if (ruleMatches && reduced && rule.style.animationName === "none") return true;
        if (walk(rule.cssRules, ruleMatches, reduced)) return true;
        continue;
      }
      if ("style" in rule && matched && reduced) {
        const style = (rule as CSSRule & { style: CSSStyleDeclaration }).style;
        if (style.animationName === "none") return true;
      }
      const nested = cssRulesOf(rule);
      if (nested && walk(nested, matched, reduced)) return true;
    }
    return false;
  };
  return Array.from(document.styleSheets).some((sheet) => {
    try {
      return walk(sheet.cssRules, false, false);
    } catch {
      // A cross-origin sheet cannot be read, and it holds none of the component's rules.
      return false;
    }
  });
}

export const PendingOnDevice: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // The state is text, not colour alone.
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
    await expect(canvasElement.querySelector('[data-state="pending"]')).not.toBeNull();
  }
};

export const Uploading: Story = {
  args: { state: "uploading" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Uploading")).toBeVisible();
    const icon = canvasElement.querySelector('[data-state="uploading"] svg');
    await expect(icon).not.toBeNull();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    await expect(getComputedStyle(icon!).animationName).toBe(reduced ? "none" : "spin");
  }
};

/**
 * The spinner is the only moving part. The story checks the loaded stylesheet, not the class name:
 * a rule under `prefers-reduced-motion: reduce` must stop the icon's animation, and the icon must
 * spin when that preference is off.
 */
export const UploadingReducedMotion: Story = {
  args: { state: "uploading" },
  play: async ({ canvasElement }) => {
    const icon = canvasElement.querySelector('[data-state="uploading"] svg');
    await expect(icon).not.toBeNull();
    await expect(hasReducedMotionStop(icon!)).toBe(true);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await expect(getComputedStyle(icon!).animationName).toBe("none");
    }
  }
};

export const Uploaded: Story = {
  args: { state: "uploaded" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Finishing upload")).toBeVisible();
    const icon = canvasElement.querySelector('[data-state="uploaded"] svg');
    await expect(getComputedStyle(icon!).animationName).toBe("none");
  }
};

export const NeedsAttention: Story = {
  args: { state: "needs-attention" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Needs review")).toBeVisible();
  }
};

export const NarrowPending: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const label = canvas.getByText("Uploads when online");
    await expect(label).toBeVisible();
    await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
  }
};

export const PendingDark: Story = {
  globals: { colorMode: "dark" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Uploads when online")).toBeVisible();
  }
};

export const NeedsAttentionDark: Story = {
  args: { state: "needs-attention" },
  globals: { colorMode: "dark" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Needs review")).toBeVisible();
  }
};
