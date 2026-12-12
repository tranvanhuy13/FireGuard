"""Search-only normalization; leave stored values and equality semantics intact."""
import unicodedata


def normalize_search(value):
    return "".join(c for c in unicodedata.normalize("NFD", value.strip().casefold())
                   if not unicodedata.combining(c)).replace("đ", "d")


def search_predicate(conn, columns, value):
    # Production uses MySQL. SQLite support is restricted to disposable offline tests.
    if conn.connection.dialect.name == "sqlite":
        conn.connection.connection.driver_connection.create_function("search_fold", 1,
            lambda text: normalize_search(str(text or "")), deterministic=True)
        expressions = [f"search_fold({column})" for column in columns]
        value = normalize_search(value)
    else:
        expressions = [f"CONVERT({column} USING utf8mb4) COLLATE utf8mb4_unicode_ci" for column in columns]
    pattern = "%" + value.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
    return "(" + " OR ".join(f"{expr} LIKE ? ESCAPE '!'" for expr in expressions) + ")", [pattern] * len(columns)
