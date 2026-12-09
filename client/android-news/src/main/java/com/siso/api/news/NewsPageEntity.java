package com.siso.api.news;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.room.Entity;

@Entity(
    tableName = "cached_news_pages",
    primaryKeys = {"organizationId", "pageOffset"}
)
public class NewsPageEntity {
    @NonNull
    public String organizationId = "";
    public int pageOffset;
    @Nullable
    public String nextCursor;
    public boolean hasMore;

    public NewsPageEntity() {}
}
