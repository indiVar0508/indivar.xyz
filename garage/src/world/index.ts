// The drive world's lazy entry: the garage reaches it only through `import('./world')`.
export { DriveWorld } from './DriveWorld';
// Called by the garage when Drive out is about to be pressed: starts the area's download.
export { prefetchArea } from './Area';
// The loading screen while the door is up and the world has not drawn yet.
export { WorldLoading } from './ui/WorldLoading';
