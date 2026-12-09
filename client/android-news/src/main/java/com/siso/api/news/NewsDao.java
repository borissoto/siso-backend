package com.siso.api.news;

import androidx.room.Dao;
import androidx.room.Insert;
import androidx.room.OnConflictStrategy;
import androidx.room.Query;
import androidx.room.Transaction;
import java.util.List;

@Dao
public abstract class NewsDao {
    @Query(
        "SELECT * FROM cached_news " +
            "WHERE organizationId = :organizationId AND sortPosition >= :pageOffset " +
            "ORDER BY sortPosition ASC LIMIT :limit"
    )
    public abstract List<NewsEntity> readNewsPage(
        String organizationId,
        int pageOffset,
        int limit
    );

    @Query(
        "SELECT * FROM cached_news_pages " +
            "WHERE organizationId = :organizationId AND pageOffset = :pageOffset LIMIT 1"
    )
    public abstract NewsPageEntity readPageInfo(String organizationId, int pageOffset);

    @Query(
        "DELETE FROM cached_news WHERE organizationId = :organizationId " +
            "AND sortPosition >= :pageOffset AND sortPosition < :pageOffset + :pageSize"
    )
    protected abstract void deleteNewsPageRange(
        String organizationId,
        int pageOffset,
        int pageSize
    );

    @Query(
        "DELETE FROM cached_news_pages " +
            "WHERE organizationId = :organizationId AND pageOffset = :pageOffset"
    )
    protected abstract void deletePageInfo(String organizationId, int pageOffset);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract void insertNews(List<NewsEntity> news);

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    protected abstract void insertPageInfo(NewsPageEntity page);

    @Transaction
    public void cachePage(
        String organizationId,
        int pageOffset,
        int pageSize,
        List<NewsEntity> news,
        NewsPageEntity pageInfo
    ) {
        deleteNewsPageRange(organizationId, pageOffset, pageSize);
        deletePageInfo(organizationId, pageOffset);
        if (!news.isEmpty()) insertNews(news);
        insertPageInfo(pageInfo);
    }

    @Query("DELETE FROM cached_news WHERE organizationId = :organizationId")
    protected abstract void deleteNewsForOrganization(String organizationId);

    @Query("DELETE FROM cached_news_pages WHERE organizationId = :organizationId")
    protected abstract void deletePagesForOrganization(String organizationId);

    @Transaction
    public void clearOrganization(String organizationId) {
        deleteNewsForOrganization(organizationId);
        deletePagesForOrganization(organizationId);
    }
}
