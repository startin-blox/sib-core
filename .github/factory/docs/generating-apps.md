# Using the factory to generate applications and components

A proposal. Nothing here is built yet. The work is listed as issues.

## The idea

Most of an application built on the store is repetitive: load a resource, show it, edit it, react to changes. So **generate what can be generated without a model**, from a description of the data. Use agents for what remains: layout, custom behaviour and unusual cases. This costs less, and generated code that follows fixed rules is easier to review.

```mermaid
flowchart TD
    shapes["SHACL shapes<br/>(the data)"] --> gen["Generator<br/>no model, no cost"]
    gen --> base["Types, test data,<br/>basic views and forms"]
    spec["app.spec.json<br/>(screens, sources, roles)"] --> tasks["One issue per screen<br/>or component"]
    base --> tasks
    tasks --> factory["Factory"]
    catalogue["Component catalogue"] -- "reuse first" --> factory
    factory --> pr["PR with specs<br/>and screenshots"]
```

## What an application is

```mermaid
flowchart TD
    app["Application: routes, layout, configuration"] --> comp["Components: display and events"]
    comp --> bind["Binding: loads, subscribes, reports state"]
    bind --> store["@startinblox/store"]
    store --> ldp[LDP] & fc[Federated catalogue] & dsp[Dataspace connector]
```

Rules that a lint rule or a test can check:

1. A component never calls `fetch`, `localStorage` or `indexedDB`. All data goes through the store.
2. A component receives a resource IRI and a store. It never contains a server address.
3. It shows four states: loading, empty, error and ready. With offline support comes a fifth, stale.
4. It uses the generated types, not hand-written property names.
5. It does not know which kind of store it uses, so the same component works with LDP or a catalogue.

## What is missing today

- **A public way to subscribe.** `LdpStore` announces changes through an internal PubSub, and `StoreMixin` listens to it. A component outside the framework has no supported way to do the same.
- **One way to write a component.** The code has two today: the mixin system registered with `Sib`, and `SolidTemplateElement`. An agent needs a single pattern with a complete example.
- **A catalogue of what exists**, so that agents reuse `solid-display` or `solid-form` instead of writing them again.
- **Typed resources.** The store returns `any` for most properties.
- **A store that works without a browser**, for fast tests. This is already planned.

## The description of an application

One file, reviewed by a person before any agent starts:

```json
{
  "name": "event-catalogue",
  "sources": { "events": { "type": "ldp", "container": "/events/", "shape": "shapes/event.ttl" } },
  "screens": [
    { "path": "/", "view": "list", "source": "events", "fields": ["name", "date"], "filters": ["date"] },
    { "path": "/new", "view": "form", "source": "events", "roles": ["editor"] }
  ]
}
```

`list`, `detail` and `form` come from the generator. Any other view becomes an issue for an agent. Server addresses stay in the deployment configuration. Roles only hide screens: the server still has to enforce access rights.

## Checks for generated code

Besides CI: the component runs against a local server with generated data, shows all of its states, passes an automated accessibility check, and attaches screenshots to the PR. A component that also works with a second kind of store proves rule 5.

## Where it lives

- **`@startinblox/store`**: the store, its binding and its types.
- **A template repository**: a working application, the rules above, and an agent instruction file. Each new application starts as a copy.
- **The factory**: a reusable workflow in one repository, called by each application, so that a fix to limits or security reaches all of them. Each application gets its own OpenRouter key and budget.

## Order

1. Finish the store: cache, then Node support.
2. Add the subscription, and one reference component written by hand. Agents copy what they see, so its quality matters most.
3. Add the catalogue, the guide and the generator.
4. Generate one small, real application. Record the cost, the review time and how many PRs were merged unchanged.
5. Build the reusable factory only if step 4 was worth it.
