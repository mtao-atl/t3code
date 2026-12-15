import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { installLinkHints } from "./linkHints";

const badges = () => [
  ...document.querySelectorAll<HTMLElement>("kbd[data-link-hint]:not([hidden])"),
];

it("narrows multi-letter hints and activates exactly the chosen link", async () => {
  const clicked = vi.fn();
  await using _screen = await render(
    <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 50px)", gap: 6 }}>
      {Array.from({ length: 32 }, (_, i) => (
        <a
          key={i}
          href={"#" + i}
          onClick={(event) => {
            event.preventDefault();
            clicked(i);
          }}
        >
          Link {i}
        </a>
      ))}
      <button type="button">Send</button>
      <a href="#hidden" hidden>
        Hidden
      </a>
      <a href="#disabled" aria-disabled="true">
        Disabled
      </a>
      <a href="#offscreen" style={{ position: "fixed", top: "200vh" }}>
        Below
      </a>
    </div>,
  );
  using commands = new DisposableStack();
  commands.defer(installLinkHints(window));
  await userEvent.keyboard("f");
  const labels = badges().map((node) => node.dataset.linkHint!);
  expect(new Set(labels).size).toBe(32);
  const index = labels.findIndex((key) => key.length === 2);
  const pair = labels[index]!;
  await userEvent.keyboard(pair[0]!);
  expect(clicked).not.toHaveBeenCalled();
  expect(badges().length).toBeLessThan(32);
  await userEvent.keyboard("{Backspace}");
  expect(badges().length).toBe(32);
  await userEvent.keyboard(`{Shift>}${pair}{/Shift}`);
  expect(clicked).toHaveBeenCalledExactlyOnceWith(index);
  expect(badges()).toHaveLength(0);
});

it("keeps the reply hint with its box when a run summary loads", async () => {
  await using _screen = await render(
    <article>
      <div data-summary />
      <form data-vimium-prompt>
        <textarea aria-label="Reply" />
      </form>
    </article>,
  );
  using commands = new DisposableStack();
  commands.defer(installLinkHints(window));
  await userEvent.keyboard("f");
  const [hint] = badges();
  const start = hint!.getBoundingClientRect().top;
  document.querySelector<HTMLElement>("[data-summary]")!.style.height = "40px";
  await expect.poll(() => hint!.getBoundingClientRect().top).toBeGreaterThan(start + 20);
  await userEvent.keyboard(hint!.dataset.linkHint!);
  expect(document.activeElement).toBe(document.querySelector("textarea"));
});

it("cancels on a layout change and leaves inputs and terminals alone", async () => {
  await using _screen = await render(
    <>
      <a href="#target">Target</a>
      <input aria-label="search" />
      <div data-terminal-owner="drawer" tabIndex={0}>
        Terminal
      </div>
    </>,
  );
  using commands = new DisposableStack();
  commands.defer(installLinkHints(window));
  await userEvent.keyboard("f");
  expect(badges()).toHaveLength(1);
  document.dispatchEvent(new Event("scroll"));
  expect(badges()).toHaveLength(0);
  document.querySelector<HTMLInputElement>("input")!.focus();
  await userEvent.keyboard("f");
  expect(document.querySelector<HTMLInputElement>("input")!.value).toBe("f");
  expect(badges()).toHaveLength(0);
  document.querySelector<HTMLElement>("[data-terminal-owner]")!.focus();
  await userEvent.keyboard("f");
  expect(badges()).toHaveLength(0);
});
