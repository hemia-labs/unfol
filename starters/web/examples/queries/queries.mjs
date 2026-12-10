export const queryHandlers = {
  async searchBooks({ term }, { signal }) {
    const response = await fetch(new URL("./books.json", import.meta.url), { signal });
    if (!response.ok) throw new Error("The library is unavailable.");
    const books = await response.json();
    const filter = term.trim().toLocaleLowerCase();
    return books.filter(book => book.title.toLocaleLowerCase().includes(filter));
  },
};
