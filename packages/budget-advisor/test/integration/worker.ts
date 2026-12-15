// The integration tests call the package directly; workerd still needs a Worker to load.
export default {
  async fetch(): Promise<Response> {
    return new Response("Budget integration tests have no Worker", { status: 404 });
  },
};
