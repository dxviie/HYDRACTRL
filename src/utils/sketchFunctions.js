/**
 * The functions a sketch makes for itself, found by reading its code, never
 * by running it: what the parameter hint and the suggestions show for them.
 *
 * - Its own helpers: top-level `function name(…)` and `const name = (…) =>`
 *   or `= function (…)`, with the parameters as written (defaults, rest,
 *   destructuring) and the `/** … *\/` comment right above, if there is one:
 *   its first lines say what the helper does, its `@param name - …` lines
 *   what each parameter is for.
 * - hydra functions it registers with `setFunction({ name, type, inputs })`,
 *   with their inputs' names and defaults. Reading the code rather than asking
 *   hydra means they show before the sketch first runs, and in the desktop
 *   app, whose sketches run on the output.
 *
 * It also lists the scripts the code loads (`loadScript("…")`, `import("…")`),
 * whose functions `hydraCompletion.js` knows when they are hydra extensions.
 *
 * Setup runs before the sketch in the same scope, so the sketch sees all of
 * Setup's helpers, and Setup sees the sketch's `function` declarations
 * (they are hoisted). A name declared twice or assigned to again is left
 * out, since which one runs can't be told from the code.
 *
 * Inspired by and partly ported from Antonio Moreno's signature assist
 * (github.com/dxviie/HYDRACTRL/pull/28).
 */
import { javascript } from "@codemirror/lang-javascript";

const parser = javascript().language.parser;

const FUNCTION_VALUES = new Set(["ArrowFunction", "FunctionExpression"]);
// hydra gives these a texture to combine with before their own inputs
const TAKES_TEXTURE = new Set(["combine", "combineCoord"]);
const TRANSFORM_TYPES = new Set(["src", "coord", "color", "combine", "combineCoord"]);

/**
 * A `/** … *\/` comment's summary and parameter notes:
 * `{ summary, params: Map<name, description> }`.
 */
export function readJsdoc(comment) {
  const lines = comment
    .replace(/^\/\*\*/, "")
    .replace(/\*\/$/, "")
    .split("\n")
    .map((line) => line.replace(/^\s*\*? ?/, "").trimEnd());
  const summary = [];
  const params = new Map();
  let current = null; // the tag the next lines continue
  for (const line of lines) {
    const text = line.trim();
    if (text.startsWith("@")) {
      const param =
        /^@(?:param|arg|argument)\s+(?:\{[^}]*\}\s*)?(\[)?(?:\.\.\.)?([\w$]+)(?:=[^\]\s]*)?\]?\s*(?:-\s*)?(.*)$/.exec(
          text,
        );
      if (param) {
        const [, , name, description] = param;
        // The same name twice: which note is meant can't be told
        current = params.has(name) ? null : name;
        if (current) params.set(name, description.trim());
        else params.set(name, "");
      } else {
        current = null;
      }
      continue;
    }
    if (current) {
      if (text) params.set(current, `${params.get(current)} ${text}`.trim());
    } else if (!params.size && text) {
      summary.push(text);
    }
  }
  for (const [name, description] of params) if (!description) params.delete(name);
  return { summary: summary.join(" "), params };
}

/** The parameters of a ParamList, as written: `{ name, label, rest }`. */
function paramsOf(read, list) {
  if (!list) return null;
  // `x => …`: one parameter, no brackets
  if (list.firstChild?.name !== "(") {
    const only = list.firstChild;
    return only ? [{ name: read(only), label: read(only), rest: false }] : [];
  }
  if (list.lastChild?.name !== ")") return null;
  const params = [];
  let start = null;
  const close = (end) => {
    if (!start) return;
    const label = read({ from: start.from, to: end });
    const rest = start.name === "Spread";
    const binding = rest ? start.nextSibling : start;
    const name = binding?.name === "VariableDefinition" ? read(binding) : null;
    params.push({ name, label, rest });
    start = null;
  };
  for (let child = list.firstChild.nextSibling; child; child = child.nextSibling) {
    if (child.name === "," || child.name === ")") {
      close(child.prevSibling ? child.prevSibling.to : child.from);
      continue;
    }
    if (/Comment$/.test(child.name)) continue;
    if (child.type.isError) return null;
    start ??= child;
  }
  return params;
}

/** The comment right above `node` (nothing but its own line break between), or null. */
function commentAbove(text, node) {
  let before = node.prevSibling;
  if (before?.name !== "BlockComment") return null;
  const comment = text.slice(before.from, before.to);
  if (!comment.startsWith("/**")) return null;
  const gap = text.slice(before.to, node.from);
  if (/\S/.test(gap) || (gap.match(/\n/g) ?? []).length > 1) return null;
  // Two comments stacked: neither clearly belongs to it
  before = before.prevSibling;
  if (before?.name === "BlockComment" && !/\n\s*\n/.test(text.slice(before.to, node.from))) {
    return null;
  }
  return comment;
}

/** What a function gives back when it is one expression, or one return. */
function returnedExpression(fn) {
  const body = fn.lastChild;
  if (!body) return null;
  if (body.name !== "Block") return body;
  const inner = [];
  for (let child = body.firstChild; child; child = child.nextSibling) {
    if (child.name !== "{" && child.name !== "}" && !/Comment$/.test(child.name)) inner.push(child);
  }
  if (inner.length !== 1 || inner[0].name !== "ReturnStatement") return null;
  const value = inner[0].firstChild?.nextSibling;
  return value && value.name !== ";" ? value : null;
}

function helperFrom(text, read, statement, nameNode, fn, isTexture) {
  const params = paramsOf(read, fn.getChild("ParamList"));
  if (!params) return null;
  const comment = commentAbove(text, statement);
  const doc = comment ? readJsdoc(comment) : { summary: "", params: new Map() };
  for (const param of params) {
    const description = param.name ? doc.params.get(param.name) : undefined;
    if (description) param.description = description;
  }
  const returned = fn.getChild("async") || fn.getChild("Star") ? null : returnedExpression(fn);
  return {
    name: read(nameNode),
    params,
    summary: doc.summary,
    returnsTexture: Boolean(returned && isTexture(returned, read)),
    hoisted: statement.name === "FunctionDeclaration",
  };
}

// --- setFunction ---------------------------------------------------------------

function propertiesOf(read, object) {
  const properties = new Map();
  if (object?.name !== "ObjectExpression") return properties;
  for (let property = object.firstChild; property; property = property.nextSibling) {
    if (property.name !== "Property") continue;
    const key = property.firstChild;
    const value = property.lastChild;
    if (!key || !value || key === value) continue;
    const name =
      key.name === "PropertyDefinition"
        ? read(key)
        : key.name === "String"
          ? unquote(read(key))
          : null;
    if (name) properties.set(name, value);
  }
  return properties;
}

function unquote(literal) {
  return literal.slice(1, -1);
}

/** A literal default as hydra would show it: numbers, and strings in quotes. */
function literalOf(read, node) {
  if (!node) return undefined;
  if (node.name === "Number") return read(node);
  if (node.name === "String") return read(node);
  if (node.name === "UnaryExpression" && node.lastChild?.name === "Number") return read(node);
  return undefined;
}

function registrationFrom(read, call) {
  const args = call.getChild("ArgList");
  const definition = propertiesOf(read, args?.firstChild?.nextSibling);
  const nameNode = definition.get("name");
  const typeNode = definition.get("type");
  if (nameNode?.name !== "String" || typeNode?.name !== "String") return null;
  const name = unquote(read(nameNode));
  const type = unquote(read(typeNode));
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || !TRANSFORM_TYPES.has(type)) return null;
  const params = [];
  if (TAKES_TEXTURE.has(type)) params.push({ name: "texture", label: "texture" });
  const inputs = definition.get("inputs");
  if (inputs?.name === "ArrayExpression") {
    for (let input = inputs.firstChild; input; input = input.nextSibling) {
      if (input.name !== "ObjectExpression") continue;
      const fields = propertiesOf(read, input);
      const inputName = fields.get("name");
      if (inputName?.name !== "String") continue;
      const param = { name: unquote(read(inputName)) };
      const fallback = literalOf(read, fields.get("default"));
      param.label = fallback === undefined ? param.name : `${param.name} = ${fallback}`;
      params.push(param);
    }
  }
  return { name, type, params };
}

// --- reading a whole tab ---------------------------------------------------------

/**
 * Everything one tab's code makes: `{ helpers, registered }`, both maps by
 * name, and `scripts`, the addresses it loads in order. `tree` is the code's syntax tree when there is one already (the open
 * tab's); `isTexture(node, read)` says whether an expression is a hydra chain.
 */
export function scanCode(text, { tree = parser.parse(text), isTexture = () => false } = {}) {
  const read = (node) => text.slice(node.from, node.to);
  const helpers = new Map();
  const registered = new Map();
  const scripts = [];
  const doubtful = new Set();

  const keep = (helper) => {
    if (!helper) return;
    if (helpers.has(helper.name)) doubtful.add(helper.name);
    else helpers.set(helper.name, helper);
  };

  for (let statement = tree.topNode.firstChild; statement; statement = statement.nextSibling) {
    if (statement.name === "FunctionDeclaration") {
      const name = statement.getChild("VariableDefinition");
      if (name) keep(helperFrom(text, read, statement, name, statement, isTexture));
    } else if (statement.name === "VariableDeclaration") {
      const declared = statement.getChildren("VariableDefinition");
      for (const name of declared) {
        const value = name.nextSibling?.name === "Equals" ? name.nextSibling.nextSibling : null;
        if (value && FUNCTION_VALUES.has(value.name) && declared.length === 1) {
          keep(helperFrom(text, read, statement, name, value, isTexture));
        } else if (helpers.has(read(name))) {
          doubtful.add(read(name));
        } else {
          // Not a function: a later helper of the same name is doubtful too
          helpers.set(read(name), null);
        }
      }
    }
  }

  const load = (address) => {
    if (address?.name === "String") scripts.push(unquote(read(address)));
  };

  // Calls to setFunction and loadScript, and names assigned to again, anywhere
  // in the code
  tree.iterate({
    enter(ref) {
      if (ref.name === "AssignmentExpression") {
        const target = ref.node.firstChild;
        if (target?.name === "VariableName") doubtful.add(read(target));
      } else if (ref.name === "CallExpression") {
        const callee = ref.node.firstChild;
        if (callee?.name === "VariableName" && read(callee) === "setFunction") {
          const registration = registrationFrom(read, ref.node);
          if (registration) registered.set(registration.name, registration);
        } else if (callee?.name === "VariableName" && read(callee) === "loadScript") {
          load(ref.node.getChild("ArgList")?.firstChild?.nextSibling);
        }
      } else if (ref.name === "DynamicImport") {
        load(ref.node.getChild("String"));
      }
    },
  });

  for (const name of doubtful) helpers.delete(name);
  for (const [name, helper] of helpers) if (!helper) helpers.delete(name);
  return { helpers, registered, scripts };
}

/**
 * What both tabs make, as seen from the open one: the open tab's own helpers,
 * plus Setup's when the sketch is open, or the sketch's `function`
 * declarations when Setup is; and everything either registers or loads, in
 * the order it runs, Setup first.
 */
export function combineScopes(open, other, otherTab) {
  const helpers = new Map();
  if (other) {
    for (const [name, helper] of other.helpers) {
      if (otherTab === "setup" || helper.hoisted) helpers.set(name, helper);
    }
  }
  for (const [name, helper] of open.helpers) helpers.set(name, helper);
  const registered = new Map([...(other?.registered ?? []), ...open.registered]);
  const theirs = other?.scripts ?? [];
  const scripts =
    otherTab === "setup" ? [...theirs, ...open.scripts] : [...open.scripts, ...theirs];
  return { helpers, registered, scripts };
}
