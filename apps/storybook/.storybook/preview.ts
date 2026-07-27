import type { Preview } from "@storybook/react-vite";
import "@nunc/ui/styles.css";
import "@fontsource-variable/figtree";

const preview: Preview = {
  parameters: {
    a11y: {
      test: "error"
    },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i
      }
    },
    layout: "centered"
  }
};

export default preview;
