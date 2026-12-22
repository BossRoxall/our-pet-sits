# The printed book

"Make a book" lays out a PDF from the selected photos, the stories, the captions and the pets. This page is about paper: what the file is like, and which print services will take it. The services' rules were read in December 2026 and change, so check them again before a big order.

## The file

- Three page sizes: US Letter (8.5 × 11 in), A4 (8.27 × 11.69 in) and square (8.5 × 8.5 in). Pages are single, in order, and always an even number.
- With "Add an edge for a print service to trim", every page is 0.125 in (3.18 mm) bigger on all four sides, and the PDF's TrimBox says where it will be cut.
- Margins are 1 in on the bound side, 0.6 in on the outside, 0.7 in at the top and 0.85 in at the bottom.
- Photos are sRGB JPEGs at up to 300 dpi. They are drawn again for the book, so they carry no location, date or camera details. A photo is never printed larger than 150 dpi would allow, and the preview names the ones kept small for that reason.
- Fonts are embedded, maps are lines, and nothing is transparent.
- The first page is a cover. The second has the credits for the maps, which have to stay.

## Print services

| | Lulu | Amazon KDP | Blurb |
| --- | --- | --- | --- |
| US Letter | Yes | Yes, paperback | Only as a magazine |
| A4 | Yes | Yes, paperback | No |
| Square, 8.5 in | Yes | Yes, paperback | No. Its squares are 5, 7 and 12 in |
| Edge to trim | 0.125 in on all four sides, as made here | 0.125 in on three sides, none where it is bound | 0.125 in on all four sides |
| Pages | Paperback 32 or more, hardcover 24 or more | 24 to 590 in the best colour | 20 or more |
| Colour | sRGB is accepted | Not stated on the pages read | Asks for CMYK in a PDF/X-3 file |
| Largest file | Not stated | 650 MB | 2 GB |
| Cover | A separate file | A separate file | A separate file |

Lulu takes all three sizes as they come out of the app, with the edge added. KDP needs a page without the extra 0.125 in on the bound side, which the app doesn't make, so leave the edge off there. KDP may still object to the first page, which is coloured right to its edges. Blurb would need the file converted first.

Every service wants its real cover as a separate file, made with its own template once the number of pages is known. The app doesn't make that one. Its first page then works as a title page.

No book from the app has been sent to a printer yet. Order one copy before ordering several.

Sources: [Lulu's book creation guide](https://assets.lulu.com/media/guides/en/lulu-book-creation-guide.pdf), [Lulu on PDF settings](https://help.lulu.com/en/support/solutions/articles/64000255519-pdf-creation-settings), [KDP on trim size, bleed and margins](https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6), [KDP's paperback guidelines](https://kdp.amazon.com/en_US/help/topic/G201857950), [Blurb's PDF to Book](https://www.blurb.com/pdf-to-book).

## How it is made

`src/ui/owner/book/pages.ts` builds each page as an ordinary element of a fixed size and measures the words as it goes. The preview shows those elements, and saving prints the same ones, so the two can't differ. `src/shared/book.ts` decides how photos share a page: it tries every way to put up to six in rows and keeps the one that wastes the least paper without making any photo small.

Saving goes a few pages at a time. The photos for those pages are drawn at the size they are printed, a hidden window prints them, and `src/main/pdf.ts` adds the result to a file in the app's own folder. The finished file is moved to where the person chose, so stopping leaves nothing behind. Chromium keeps every photo that a window has printed, so each part gets a new window. Measured over all the app's processes, saving peaked at 2.1 GB for a book of 102 pages and for one of 420.
