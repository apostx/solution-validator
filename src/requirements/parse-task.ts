import type { Registry } from "../core/registry";
import { issuesToFindings, validateSchema } from "../core/schema-issues";
import { isTraitId } from "../core/traits";
import { createFinding, type Finding, hasErrors, sortFindings } from "../messages/finding";
import { cloneJson } from "../util/json";
import { type Selector, type SingleRequirement, Task } from "./task-schema";

export type ParseTaskResult =
  | { readonly ok: true; readonly task: Task; readonly findings: readonly Finding[] }
  | { readonly ok: false; readonly findings: readonly Finding[] };

/**
 * Checks a task against the task schema and the registry: packs, unique ids, known types,
 * categories, traits, actions and ports, id selectors that refer to provided components, and
 * role selectors that refer to declared roles.
 * It never throws for invalid input. JSON text is accepted as well.
 */
export function parseTask(input: unknown, registry: Registry): ParseTaskResult {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, findings: [createFinding("JSON_INVALID", [], {})] };
    }
  }
  const issues = validateSchema(Task, value);
  if (issues.length > 0) return { ok: false, findings: issuesToFindings(issues, []) };
  const task = cloneJson(value) as Task;
  const findings = sortFindings(checkTask(task, registry));
  return hasErrors(findings) ? { ok: false, findings } : { ok: true, task, findings };
}

function checkTask(task: Task, registry: Registry): Finding[] {
  const findings: Finding[] = [];
  for (const pack of task.packs) {
    if (!registry.getPack(pack)) findings.push(createFinding("TASK_PACK_UNKNOWN", [], { pack }));
  }
  const packs = registry.resolvePacks(task.packs);
  const usable = (pack: string | undefined) => pack !== undefined && packs.includes(pack);
  const unknown = (subject: string, path: string, kind: string, id: string) =>
    findings.push(createFinding("TASK_REFERENCE_UNKNOWN", [subject], { path, kind, id }));

  const provided = task.provided ?? [];
  const counts = new Map<string, number>();
  const members = task.requirements.flatMap((requirement) =>
    requirement.type === "any-of" ? requirement.requirements : [],
  );
  for (const element of [...provided, ...task.requirements, ...members]) {
    counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
  }
  for (const [id, count] of counts) {
    if (count > 1) findings.push(createFinding("TASK_ID_DUPLICATE", [id], { id }));
  }

  provided.forEach((component, index) => {
    if (!usable(registry.getType(component.type)?.pack)) {
      unknown(component.id, `/provided/${index}/type`, "type", component.type);
    }
  });

  const roles = new Set<string>();
  for (const role of task.roles ?? []) {
    if (roles.has(role.id))
      findings.push(createFinding("TASK_ROLE_DUPLICATE", [], { role: role.id }));
    roles.add(role.id);
  }

  const providedIds = new Set(provided.map((component) => component.id));
  const checkSelector = (subject: string, path: string, selector: Selector) => {
    if (selector.role !== undefined && !roles.has(selector.role)) {
      findings.push(
        createFinding("TASK_ROLE_UNKNOWN", [subject], {
          path: `${path}/role`,
          role: selector.role,
        }),
      );
    }
    if (selector.id !== undefined && !providedIds.has(selector.id)) {
      findings.push(
        createFinding("TASK_SELECTOR_NOT_PROVIDED", [subject], {
          path: `${path}/id`,
          id: selector.id,
        }),
      );
    }
    if (selector.type !== undefined && !usable(registry.getType(selector.type)?.pack)) {
      unknown(subject, `${path}/type`, "type", selector.type);
    }
    if (selector.category !== undefined && !usable(registry.getCategory(selector.category)?.pack)) {
      unknown(subject, `${path}/category`, "category", selector.category);
    }
    if (selector.trait !== undefined && !isTraitId(selector.trait)) {
      unknown(subject, `${path}/trait`, "trait", selector.trait);
    }
  };

  const checkRequirement = (requirement: SingleRequirement, path: string) => {
    if (
      requirement.type === "uses" ||
      requirement.type === "redundant" ||
      requirement.type === "failover" ||
      requirement.type === "recoverable" ||
      requirement.type === "encrypted" ||
      requirement.type === "configured" ||
      requirement.type === "least-privilege"
    ) {
      checkSelector(requirement.id, `${path}/select`, requirement.select);
      if (requirement.type === "configured") {
        requirement.controls.forEach((control, position) => {
          if (!usable(registry.getControl(control)?.pack)) {
            unknown(requirement.id, `${path}/controls/${position}`, "control", control);
          }
        });
      }
      if (
        requirement.type === "uses" &&
        requirement.min !== undefined &&
        requirement.max !== undefined &&
        requirement.min > requirement.max
      ) {
        findings.push(
          createFinding("TASK_USES_RANGE_INVALID", [requirement.id], {
            requirement: requirement.id,
            min: requirement.min,
            max: requirement.max,
          }),
        );
      }
      return;
    }
    checkSelector(requirement.id, `${path}/from`, requirement.from);
    checkSelector(requirement.id, `${path}/to`, requirement.to);
    if (requirement.type === "reachable") {
      requirement.via?.forEach((selector, position) => {
        checkSelector(requirement.id, `${path}/via/${position}`, selector);
      });
      if (requirement.viaEvery === true && requirement.via === undefined) {
        findings.push(
          createFinding("TASK_VIA_EVERY_WITHOUT_VIA", [requirement.id], {
            requirement: requirement.id,
            path: `${path}/viaEvery`,
          }),
        );
      }
    }
    if (requirement.action !== undefined && !usable(registry.getAction(requirement.action)?.pack)) {
      unknown(requirement.id, `${path}/action`, "action", requirement.action);
    }
    if (
      requirement.type === "reachable" &&
      typeof requirement.port === "string" &&
      !usable(registry.getPort(requirement.port)?.pack)
    ) {
      unknown(requirement.id, `${path}/port`, "port", requirement.port);
    }
  };

  task.requirements.forEach((requirement, index) => {
    const path = `/requirements/${index}`;
    if (requirement.type === "any-of") {
      requirement.requirements.forEach((member, position) => {
        checkRequirement(member, `${path}/requirements/${position}`);
      });
    } else {
      checkRequirement(requirement, path);
    }
  });
  return findings;
}
