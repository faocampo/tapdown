export type ArchitectureComponentVersion = { key: string; name: string; kind: string; description?: string | null };
export type ArchitectureRelationshipVersion = { sourceKey: string; targetKey: string; type: string };

type Change<T> = { key: string; before: T; after: T };

export function diffArchitectureSnapshots(from: { id: string; revision: string; components: ArchitectureComponentVersion[]; relationships: ArchitectureRelationshipVersion[] }, to: { id: string; revision: string; components: ArchitectureComponentVersion[]; relationships: ArchitectureRelationshipVersion[] }) {
  const fromComponents = new Map(from.components.map((component) => [component.key, component]));
  const toComponents = new Map(to.components.map((component) => [component.key, component]));
  const addedComponents = [...toComponents.entries()].filter(([key]) => !fromComponents.has(key)).map(([, component]) => component).sort((left, right) => left.key.localeCompare(right.key));
  const removedComponents = [...fromComponents.entries()].filter(([key]) => !toComponents.has(key)).map(([, component]) => component).sort((left, right) => left.key.localeCompare(right.key));
  const changedComponents: Array<Change<ArchitectureComponentVersion>> = [];
  for (const [key, before] of fromComponents) { const after = toComponents.get(key); if (after && JSON.stringify(before) !== JSON.stringify(after)) changedComponents.push({ key, before, after }); }
  changedComponents.sort((left, right) => left.key.localeCompare(right.key));

  const relationshipKey = (relationship: ArchitectureRelationshipVersion) => `${relationship.sourceKey}->${relationship.targetKey}:${relationship.type}`;
  const fromRelationships = new Map(from.relationships.map((relationship) => [relationshipKey(relationship), relationship]));
  const toRelationships = new Map(to.relationships.map((relationship) => [relationshipKey(relationship), relationship]));
  const addedRelationships = [...toRelationships.entries()].filter(([key]) => !fromRelationships.has(key)).map(([, relationship]) => relationship).sort((left, right) => relationshipKey(left).localeCompare(relationshipKey(right)));
  const removedRelationships = [...fromRelationships.entries()].filter(([key]) => !toRelationships.has(key)).map(([, relationship]) => relationship).sort((left, right) => relationshipKey(left).localeCompare(relationshipKey(right)));
  return { from: { id: from.id, revision: from.revision }, to: { id: to.id, revision: to.revision }, components: { added: addedComponents, removed: removedComponents, changed: changedComponents }, relationships: { added: addedRelationships, removed: removedRelationships }, summary: { componentsAdded: addedComponents.length, componentsRemoved: removedComponents.length, componentsChanged: changedComponents.length, relationshipsAdded: addedRelationships.length, relationshipsRemoved: removedRelationships.length } };
}
