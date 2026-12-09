package com.siso.api.news;

import androidx.annotation.NonNull;
import androidx.room.Entity;
import androidx.room.Index;

@Entity(
    tableName = "cached_news",
    primaryKeys = {"organizationId", "newsId"},
    indices = {@Index(value = {"organizationId", "sortPosition"})}
)
public class NewsEntity {
    @NonNull
    public String organizationId = "";
    @NonNull
    public String newsId = "";
    @NonNull
    public String payload = "";
    public int sortPosition;

    public NewsEntity() {}
}
