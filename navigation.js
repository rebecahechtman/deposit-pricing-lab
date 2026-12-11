(function () {
  "use strict";

  const panels = new Map(Array.from(document.querySelectorAll("[data-view]"), el => [el.dataset.view, el]));
  const navLinks = [...document.querySelectorAll("nav a")];
  const cleanPaths = document.documentElement.hasAttribute("data-page-paths");
  const legacy = { main: "home", comparison: "peers", validation: "history/validation", fieldnote: "home/fieldnote" };

  function href(route) {
    const [page, section] = route.split("/");
    return cleanPaths ? "/" + page + (section ? "#" + section : "") : "#/" + route;
  }

  function readRoute() {
    const fragment = location.hash.slice(1);
    if (fragment.startsWith("/")) return fragment.slice(1);
    if (Object.hasOwn(legacy, fragment)) return legacy[fragment];
    if (panels.has(fragment)) return fragment;
    if (!cleanPaths) return "home";
    const page = location.pathname.split("/")[1] || "home";
    const anchor = fragment && document.getElementById(fragment);
    return anchor && panels.get(page)?.contains(anchor) ? page + "/" + fragment : page;
  }

  for (const link of document.querySelectorAll('a[href^="#/"]')) {
    const route = link.getAttribute("href").slice(2);
    link.dataset.route = route;
    link.setAttribute("href", href(route));
  }

  let current;
  function show(route, focus = false) {
    const [requested, section] = route.split("/");
    const page = panels.has(requested) ? requested : "home";
    const panel = panels.get(page);
    const heading = panel.querySelector("h1");
    for (const [name, view] of panels) view.hidden = name !== page;
    for (const link of navLinks) {
      if (link.dataset.route === page) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    document.documentElement.dataset.page = page;
    document.title = navLinks.find(link => link.dataset.route === page).textContent.trim() + " · Deposit Pricing Lab";
    const slot = panel.querySelector(".bank-controls-slot");
    const controls = document.getElementById("bank-controls");
    if (slot && controls.parentElement !== slot) slot.append(controls);
    const target = section && document.getElementById(section);
    const anchor = target && panel.contains(target) ? target : null;
    if (anchor?.id === "fieldnote") document.getElementById("case-example").open = true;
    current = route;
    if (route === "scenario/sofi-happen") window.dispatchEvent(new CustomEvent("sofi-happen-case"));
    if (route === "scenario/match-peers") window.dispatchEvent(new CustomEvent("match-peer-pricing"));
    window.dispatchEvent(new CustomEvent("pricing-page", { detail: page }));
    if (focus) {
      const el = anchor || heading;
      el.setAttribute("tabindex", "-1");
      el.focus({ preventScroll: true });
    }
    if (anchor) anchor.scrollIntoView();
    else if (focus) window.scrollTo({ top: 0, behavior: "instant" });
  }

  function fromLocation() {
    const route = readRoute();
    if (route !== current) show(route, true);
  }

  document.addEventListener("click", event => {
    const link = event.target.closest("a[data-route]");
    if (!link || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const route = link.dataset.route;
    if (route !== current) {
      // Embedded HTML viewers can restrict the address bar while allowing
      // the page itself to remain interactive.
      try {
        if (cleanPaths) window.history.pushState(null, "", href(route));
        else if (location.protocol !== "about:") location.hash = href(route);
      } catch (error) {
        if (error.name !== "SecurityError") throw error;
      }
    }
    show(route, true);
  });

  document.querySelector(".skip").addEventListener("click", event => {
    event.preventDefault();
    document.getElementById("main").focus();
  });
  window.addEventListener("popstate", fromLocation);
  window.addEventListener("hashchange", fromLocation);
  window.PricingPages = { href, ready: () => show(current || readRoute()) };
  show(readRoute());
})();
