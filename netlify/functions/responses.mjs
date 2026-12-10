return response(500, {
  error: "Nie udalo sie zapisac odpowiedzi",
  details: errorDetails,
  status: result.status
});
