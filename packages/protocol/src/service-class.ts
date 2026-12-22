// SPDX-License-Identifier: Apache-2.0
import list from '../service-classes.json' with { type: 'json' };

/** The API a service speaks, for example `llm::ollama`, and what it is in plain words. */
export interface ServiceClass {
  readonly id: string;
  readonly service: string;
}

/** Every class Hestia knows by name; anything else is `x::<name>`. */
export const serviceClasses: readonly ServiceClass[] = list.classes;

const custom = new RegExp(`^${list.customNamespace}::[a-z0-9]+(?:-[a-z0-9]+)*$`);

/** Whether `id` is a listed class or a well-formed custom one. */
export function isServiceClass(id: string): boolean {
  return serviceClasses.some((c) => c.id === id) || custom.test(id);
}
