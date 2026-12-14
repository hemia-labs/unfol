import { createGenerator } from "@unfol/generator";
import { createUnfol, defineComponent } from "@unfol/runtime";

const button = { props: { title: { type: "string" } }, events: ["press"] };
const Reserve = defineComponent({
  ...button,
  mount({ props, emit }) {
    const element = document.createElement("button");
    element.textContent = props.title;
    element.onclick = () => emit("press");
    return { element, update(next) { element.textContent = next.title; } };
  },
});

const request = {
  prompt: "Reserve a library book",
  schemaVersion: "1.2",
  dataShape: { title: { type: "string" } },
  catalog: {
    components: { Reserve: button },
    actions: { "library.hold": { description: "Hold a book", args: { book: { type: "string" } } } },
  },
};

window.reservations = [];
window.start = async () => {
  const generate = createGenerator(async () => JSON.stringify({
    schemaVersion: "1.2",
    id: "library",
    root: {
      id: "hold", type: "Reserve", bind: { title: "data.title" },
      on: { press: { action: "library.hold", args: { book: { from: "data.title" } } } },
    },
  }));
  const result = await generate(request);
  if (!result.ok) throw new Error(result.message);
  const host = createUnfol({
    components: { Reserve },
    actions: { "library.hold"(args) { window.reservations.push(args.book); } },
  });
  const view = host.mount("#app", result.spec, { data: { title: "Solaris" } });
  window.changeBook = title => view.updateData({ title });

  const invalid = await generate({ ...request, catalog: { ...request.catalog, components: {} } });
  return invalid.code;
};
